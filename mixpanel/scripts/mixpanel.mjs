#!/usr/bin/env node

// Mixpanel for agents: list projects, export raw events, and call the hosted MCP server's tools,
// all with one service account (HTTP Basic auth).

import fs from 'node:fs'
import { once } from 'node:events'

const USERNAME = process.env.MIXPANEL_DEV_MCP_USERNAME
const SECRET = process.env.MIXPANEL_DEV_MCP_SECRET
const MCP_URL = process.env.MIXPANEL_MCP_URL || 'https://mcp.mixpanel.com/mcp'

// /api/app/me reports each project's domain; raw export is served from that region's data host.
const EXPORT_HOSTS = {
    'mixpanel.com': 'https://data.mixpanel.com',
    'eu.mixpanel.com': 'https://data-eu.mixpanel.com',
    'in.mixpanel.com': 'https://data-in.mixpanel.com',
}

const USAGE = `Usage:
  mixpanel.mjs projects
  mixpanel.mjs export --project P --from YYYY-MM-DD --to YYYY-MM-DD [--event NAME]... [--where EXPR] [--limit N] [--ms] [--out FILE]
  mixpanel.mjs tools [--write]
  mixpanel.mjs schema TOOL
  mixpanel.mjs call TOOL ['{"json":"args"}' | @args.json] [--project P] [--allow-write]

P is a numeric project id or part of a project name (see \`projects\`).`

function die(msg) {
    console.error(msg)
    process.exit(1)
}

function basicCredentials() {
    if (!USERNAME || !SECRET) {
        die('MIXPANEL_DEV_MCP_USERNAME and MIXPANEL_DEV_MCP_SECRET must be set (a Mixpanel service account).')
    }
    return Buffer.from(`${USERNAME}:${SECRET}`).toString('base64')
}

async function failResponse(res, what) {
    const body = (await res.text()).slice(0, 1000)
    const hint = {
        401: ' (check the service account username and secret)',
        403: ' (the service account lacks access to this project or action)',
        429: ' (rate limited: raw export allows 60 queries per hour per project)',
    }[res.status] || ''
    die(`${what} failed: HTTP ${res.status}${hint}\n${body}`)
}

// ── Projects ────────────────────────────────────────────────────────────────

async function fetchProjects() {
    const res = await fetch('https://mixpanel.com/api/app/me', {
        headers: { Authorization: `Basic ${basicCredentials()}` },
    })
    if (!res.ok) await failResponse(res, 'Listing projects')
    const { results } = await res.json()
    return Object.entries(results.projects || {}).map(([id, p]) => ({
        id: Number(id),
        name: p.name,
        domain: p.domain,
        timezone: p.timezone,
        role: p.role?.name,
    }))
}

async function resolveProject(ref) {
    if (!ref) die('--project is required (an id or part of a name; see `projects`).')
    const projects = await fetchProjects()
    const byId = projects.find((p) => String(p.id) === String(ref))
    if (byId) return byId
    const matches = projects.filter((p) => p.name.toLowerCase().includes(String(ref).toLowerCase()))
    if (matches.length === 1) return matches[0]
    const list = projects.map((p) => `  ${p.id}  ${p.name}`).join('\n')
    die(`${matches.length ? 'Ambiguous' : 'Unknown'} project "${ref}". Projects:\n${list}`)
}

// ── Raw event export ────────────────────────────────────────────────────────

async function exportEvents(opts) {
    for (const key of ['from', 'to']) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(opts[key] || '')) die(`--${key} YYYY-MM-DD is required.`)
    }
    const project = await resolveProject(opts.project)
    const host = EXPORT_HOSTS[project.domain]
    if (!host) die(`No export host known for project domain "${project.domain}".`)

    const params = new URLSearchParams({ project_id: project.id, from_date: opts.from, to_date: opts.to })
    if (opts.event.length) params.set('event', JSON.stringify(opts.event))
    if (opts.where) params.set('where', opts.where)
    if (opts.limit) params.set('limit', opts.limit)
    if (opts.ms) params.set('time_in_ms', 'true')

    const res = await fetch(`${host}/api/2.0/export?${params}`, {
        headers: { Authorization: `Basic ${basicCredentials()}` },
    })
    if (!res.ok) await failResponse(res, 'Export')

    const out = opts.out ? fs.createWriteStream(opts.out) : process.stdout
    let lines = 0
    for await (const chunk of res.body) {
        for (const byte of chunk) if (byte === 10) lines++
        if (!out.write(chunk)) await once(out, 'drain')
    }
    if (opts.out) {
        out.end()
        await once(out, 'finish')
    }
    console.error(`${lines} events from ${project.name} (${project.id}), ${opts.from}..${opts.to}${opts.out ? ` -> ${opts.out}` : ''}`)
}

// ── MCP (streamable HTTP) ───────────────────────────────────────────────────

async function openMcpSession() {
    const headers = {
        Authorization: `Bearer Basic ${basicCredentials()}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
    }
    let nextId = 1

    async function post(message, what) {
        const res = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(message) })
        if (!res.ok) await failResponse(res, what)
        return res
    }

    async function request(method, params) {
        const id = nextId++
        const res = await post({ jsonrpc: '2.0', id, method, params }, `MCP ${method}`)
        const reply = parseMcpReply(await res.text(), res.headers.get('content-type'), id)
        if (reply.error) die(`MCP ${method} error: ${JSON.stringify(reply.error)}`)
        return { reply: reply.result, res }
    }

    const { reply: init, res } = await request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'pi-skills-mixpanel', version: '1' },
    })
    const sessionId = res.headers.get('mcp-session-id')
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    headers['MCP-Protocol-Version'] = init.protocolVersion
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, 'MCP initialized')

    return {
        listTools: async () => (await request('tools/list', {})).reply.tools,
        callTool: async (name, args) => (await request('tools/call', { name, arguments: args })).reply,
    }
}

// The server answers with JSON or with an SSE stream that may carry notifications before the reply.
function parseMcpReply(text, contentType, id) {
    const messages = contentType?.includes('text/event-stream')
        ? text.split(/\r?\n\r?\n/).map((event) =>
              event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n'))
            .filter(Boolean).map((data) => JSON.parse(data))
        : [JSON.parse(text)]
    const reply = messages.find((m) => m.id === id)
    if (!reply) die(`MCP reply ${id} missing from response:\n${text.slice(0, 1000)}`)
    return reply
}

function isReadOnly(tool) {
    return tool.annotations?.readOnlyHint === true
}

async function listTools(opts) {
    const tools = await (await openMcpSession()).listTools()
    for (const tool of tools) {
        if (!opts.write && !isReadOnly(tool)) continue
        const summary = (tool.description || '')
            .split('\n').map((l) => l.trim())
            .find((l) => l && !l.startsWith('Required tools:')) || ''
        console.log(`${tool.name}\t${isReadOnly(tool) ? 'read' : 'WRITE'}\t${summary.slice(0, 140)}`)
    }
}

async function findTool(session, name) {
    const tools = await session.listTools()
    const tool = tools.find((t) => t.name.toLowerCase() === String(name).toLowerCase())
    if (!tool) die(`Unknown tool "${name}". Run \`tools --write\` to list them.`)
    return tool
}

async function showSchema(name) {
    if (!name) die('Usage: schema TOOL')
    const tool = await findTool(await openMcpSession(), name)
    console.log(`${tool.name} (${isReadOnly(tool) ? 'read-only' : 'WRITES to Mixpanel'})\n`)
    console.log(tool.description)
    console.log('\nInput schema:')
    console.log(JSON.stringify(tool.inputSchema, null, 2))
}

function parseToolArgs(raw) {
    if (!raw) return {}
    const text = raw.startsWith('@') ? fs.readFileSync(raw.slice(1), 'utf8') : raw
    try {
        return JSON.parse(text)
    } catch (e) {
        die(`Tool arguments are not valid JSON: ${e.message}`)
    }
}

async function callTool(name, rawArgs, opts) {
    if (!name) die('Usage: call TOOL [JSON|@file] [--project P] [--allow-write]')
    const args = parseToolArgs(rawArgs)
    if (opts.project && args.project_id === undefined) args.project_id = (await resolveProject(opts.project)).id

    const session = await openMcpSession()
    const tool = await findTool(session, name)
    if (!isReadOnly(tool) && !opts.allowWrite) {
        die(`${tool.name} changes Mixpanel. Rerun with --allow-write only when the user asked for this change.`)
    }

    const result = await session.callTool(tool.name, args)
    const text = (result.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n')
    const output = text || JSON.stringify(result.structuredContent ?? result, null, 2)
    if (result.isError) die(output)
    console.log(output)
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
    const opts = { event: [], positional: [] }
    const flags = { '--project': 'project', '--from': 'from', '--to': 'to', '--where': 'where', '--limit': 'limit', '--out': 'out' }
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (flags[arg]) opts[flags[arg]] = argv[++i]
        else if (arg === '--event') opts.event.push(argv[++i])
        else if (arg === '--ms') opts.ms = true
        else if (arg === '--write') opts.write = true
        else if (arg === '--allow-write') opts.allowWrite = true
        else if (arg === '-h' || arg === '--help') opts.help = true
        else if (arg.startsWith('--')) die(`Unknown option ${arg}\n\n${USAGE}`)
        else opts.positional.push(arg)
    }
    return opts
}

const [command, ...rest] = process.argv.slice(2)
const opts = parseArgs(rest)

if (!command || opts.help) {
    console.log(USAGE)
} else if (command === 'projects') {
    console.log(JSON.stringify(await fetchProjects(), null, 2))
} else if (command === 'export') {
    await exportEvents(opts)
} else if (command === 'tools') {
    await listTools(opts)
} else if (command === 'schema') {
    await showSchema(opts.positional[0])
} else if (command === 'call') {
    await callTool(opts.positional[0], opts.positional[1], opts)
} else {
    die(`Unknown command "${command}"\n\n${USAGE}`)
}
