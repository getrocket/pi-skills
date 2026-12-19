#!/usr/bin/env node

// Runs a Gemini conversation through the Antigravity server that the desktop app keeps in this
// machine, so the conversation shows in the app's sidebar. Conversations started with `agy` live in
// a separate store that the app lists only as "from CLI" and cannot open. When that server isn't
// running, this falls back to `agy`.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const DEFAULT_MODEL = 'gemini-4-neon-xhigh'
const POLL_MS = 5000
const GEMINI_HOME = path.join(os.homedir(), '.gemini')
const APP_DATA = path.join(GEMINI_HOME, 'antigravity')
const CLI_DATA = path.join(GEMINI_HOME, 'antigravity-cli')

const USAGE = `Usage:
  antigravity-conversation.mjs start [--title TITLE] [--model SLUG] [--timeout DURATION] < brief
  antigravity-conversation.mjs resume CONVERSATION_ID [--model SLUG] [--timeout DURATION] < follow-up
  antigravity-conversation.mjs show CONVERSATION_ID

start and resume print the conversation id on stderr and Gemini's final reply on stdout.
The title defaults to the brief's first line. --model defaults to ${DEFAULT_MODEL}.
DURATION is like 30m or 2h; unlimited by default.
show prints each message sent in the conversation, with Gemini's reply to it.`

function die(msg) {
    console.error(msg)
    process.exit(1)
}

// ── Caller ──────────────────────────────────────────────────────────────────

const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Each agent puts its own conversation id in the environment of the commands it runs.
const CALLERS = [
    { env: 'CLAUDE_CODE_SESSION_ID', label: 'Claude Code session', script: 'claude/scripts/claude-session.mjs' },
    { env: 'CODEX_THREAD_ID', label: 'Codex thread', script: 'codex/scripts/codex-thread.mjs' },
    { env: 'ANTIGRAVITY_CONVERSATION_ID', label: 'Antigravity conversation', script: 'gemini/scripts/antigravity-conversation.mjs' },
]

// Ends a message with the conversation that sent it, so the agent receiving it can read that
// conversation and, when the user asks, message it. Claude Desktop keeps its sessions open, so a
// Claude Code caller can't be messaged. With no id, or several inherited ones, the sender is unknown.
function withCaller(text) {
    const callers = CALLERS.filter(({ env }) => process.env[env])
    if (callers.length !== 1) return text
    const { env, label, script } = callers[0]
    const id = process.env[env]
    const tool = path.join(SKILLS_DIR, script)
    const lines = [`Sent by an agent from ${label} ${id}, not typed by the user.`]
    if (env === 'CLAUDE_CODE_SESSION_ID') {
        lines.push('It can\'t take messages: Claude Desktop keeps it open. Put anything for it in your reply, or give it to the user.')
    } else {
        lines.push(`Read it: ${tool} show ${id}`)
        lines.push(`Message it only when the user asks you to, with the message on stdin: ${tool} resume ${id}`)
    }
    return `${text.trimEnd()}\n\n---\n${lines.join('\n')}\n`
}

// An agent started from here sets its own id; dropping the caller's leaves its commands only that one.
function childEnv() {
    const env = { ...process.env }
    for (const caller of CALLERS) delete env[caller.env]
    return env
}

function parseDuration(text) {
    if (!text) return 0
    const m = /^(\d+)(s|m|h)$/.exec(text)
    if (!m) die(`--timeout takes a duration like 30m or 2h, not "${text}".`)
    return Number(m[1]) * { s: 1000, m: 60000, h: 3600000 }[m[2]]
}

// ── The desktop app's server ────────────────────────────────────────────────

// The app writes ls_<hash>.json with the server's port and CSRF token. The file outlives the
// server across container restarts, so a server only counts once it answers.
async function findAppServer() {
    const dir = path.join(APP_DATA, 'daemon')
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^ls_[0-9a-f]+\.json$/.test(f)) : []
    for (const file of files) {
        try {
            const { httpPort, csrfToken } = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
            const server = { baseUrl: `http://127.0.0.1:${httpPort}`, csrfToken }
            await callConversations(server, 'ListConversations', { pageSize: 1 })
            return server
        } catch {
            // Stale or unreadable discovery file: try the next one.
        }
    }
    return null
}

async function post(server, url, csrfHeader, body) {
    const res = await fetch(`${server.baseUrl}/${url}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', [csrfHeader]: server.csrfToken },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status} ${text.slice(0, 500)}`)
    return text ? JSON.parse(text) : {}
}

// ConversationService is Antigravity's documented API for scripts (its built-in "conversations" skill).
function callConversations(server, method, body) {
    return post(server, `product.v1.ConversationService/${method}`, 'x-antigravity-csrf-token', body)
}

// ConversationService has no "send a message" call; this is the call the app's UI uses for follow-ups.
function sendFollowUp(server, conversationId, text) {
    return post(server, 'exa.language_server_pb.LanguageServerService/SendUserCascadeMessage',
        'x-codeium-csrf-token', { cascadeId: conversationId, items: [{ text }] })
}

// The app and agy write the same transcript format, each under its own data directory.
const transcriptPath = (dataDir, conversationId) =>
    path.join(dataDir, 'brain', conversationId, '.system_generated', 'logs', 'transcript_full.jsonl')

function readSteps(conversationId, dataDir = APP_DATA) {
    const file = transcriptPath(dataDir, conversationId)
    if (!fs.existsSync(file)) return []
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
        try {
            return [JSON.parse(line)]
        } catch {
            return [] // a line still being written
        }
    })
}

const countUserInputs = (steps) => steps.filter((s) => s.type === 'USER_INPUT').length

// Gemini's reply to a message is its last non-empty response before the next message.
const lastResponse = (steps) =>
    steps.filter((s) => s.type === 'PLANNER_RESPONSE' && typeof s.content === 'string' && s.content.trim()).pop()?.content

// Each message sent in the conversation, then Gemini's reply to it.
function formatConversation(steps) {
    const inputs = steps.flatMap((s, i) => (s.type === 'USER_INPUT' ? [i] : []))
    return inputs.map((start, n) => {
        // The server wraps each message in <USER_REQUEST> and appends metadata such as the time.
        const sent = /<USER_REQUEST>\n?([\s\S]*?)\s*<\/USER_REQUEST>/.exec(steps[start].content)?.[1] ?? steps[start].content
        const reply = lastResponse(steps.slice(start + 1, inputs[n + 1]))
        return `## Sent\n\n${sent.trim()}\n\n## Gemini\n\n${reply?.trim() || '(no reply)'}\n`
    }).join('\n')
}

// Waits until the conversation is idle with a reply to the newest message, then returns that reply.
async function waitForReply(server, conversationId, userInputsBefore, timeoutMs) {
    const deadline = timeoutMs ? Date.now() + timeoutMs : Infinity
    for (;;) {
        const { state } = await callConversations(server, 'GetConversation', { conversationId })
        const steps = readSteps(conversationId)
        const lastInput = steps.findLastIndex((s) => s.type === 'USER_INPUT')
        const answered = countUserInputs(steps) > userInputsBefore && lastInput < steps.length - 1
        if (state?.runState === 'RUN_STATE_IDLE' && answered) {
            const after = steps.slice(lastInput + 1)
            const reply = lastResponse(after)
            if (reply) return reply
            const last = after[after.length - 1]
            die(`Conversation ${conversationId} stopped without a reply (last step: ${last.type} ${last.status || ''}).`)
        }
        if (Date.now() > deadline) {
            die(`Timed out; conversation ${conversationId} is still running in Antigravity. `
                + 'An approval request in the app can also hold it: check its permission settings.')
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    }
}

// The app's server starts conversations in the home directory, with no workspace, and Gemini's
// instructions then send new files to a scratch folder. Tell it where the work is.
function withWorkingDirectory(brief) {
    const cwd = process.cwd()
    return `Work in ${cwd}: run commands from there, and read, create and edit files there (not in a scratch folder).\n\n${brief}`
}

// ── agy fallback ────────────────────────────────────────────────────────────

function runAgy(text, opts, conversationId) {
    const args = ['-p', text, '--model', opts.model || DEFAULT_MODEL, '--dangerously-skip-permissions', '--output-format', 'json']
    if (conversationId) args.push('--conversation', conversationId)
    if (opts.timeout) args.push('--print-timeout', opts.timeout)
    const run = spawnSync('agy', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: childEnv(), stdio: ['ignore', 'pipe', 'inherit'] })
    if (run.error) die(`Could not run agy: ${run.error.message}`)
    let result
    try {
        result = JSON.parse(run.stdout)
    } catch {
        die(`agy exited ${run.status} without a JSON result:\n${run.stdout.slice(0, 1000)}`)
    }
    if (result.conversation_id) console.error(`conversation ${result.conversation_id}`)
    if (result.status !== 'SUCCESS' || !result.response) {
        die(`agy ${result.status || 'failed'}: ${result.error || result.finished_reason || 'empty response'}`)
    }
    return result.response
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
    const opts = { positional: [] }
    const flags = { '--title': 'title', '--model': 'model', '--timeout': 'timeout' }
    for (let i = 0; i < argv.length; i++) {
        if (flags[argv[i]]) opts[flags[argv[i]]] = argv[++i]
        else if (argv[i] === '-h' || argv[i] === '--help') opts.help = true
        else if (argv[i].startsWith('-')) die(`Unknown option ${argv[i]}\n\n${USAGE}`)
        else opts.positional.push(argv[i])
    }
    return opts
}

async function start(text, opts) {
    const server = await findAppServer()
    if (!server) {
        console.error('Antigravity\'s server is not running here (the desktop app starts it when it connects), '
            + 'so this conversation runs in agy and will not show in the app.')
        return runAgy(text, opts)
    }
    const title = (opts.title || text.split('\n').find((line) => line.trim()) || '').replace(/^#+\s*/, '').trim()
    const { conversation } = await callConversations(server, 'CreateConversation', {
        title: title.slice(0, 120),
        model: opts.model || DEFAULT_MODEL,
        prompt: [{ text: withWorkingDirectory(text) }],
    })
    console.error(`conversation ${conversation.id}`)
    return waitForReply(server, conversation.id, 0, parseDuration(opts.timeout))
}

async function resume(conversationId, text, opts) {
    if (fs.existsSync(path.join(CLI_DATA, 'conversations', `${conversationId}.db`))) return runAgy(text, opts, conversationId)
    if (!fs.existsSync(path.join(APP_DATA, 'conversations', `${conversationId}.db`))) {
        die(`No Antigravity conversation ${conversationId} on this machine.`)
    }
    const server = await findAppServer()
    if (!server) die('This conversation belongs to the Antigravity app, whose server is not running here. Connect the app to this machine once, then retry.')
    if (opts.model) console.error('--model is ignored on follow-ups in the app: the conversation keeps its model.')
    // A running conversation may be waiting on this script's caller, and would then never answer.
    const { state } = await callConversations(server, 'GetConversation', { conversationId })
    if (state?.runState && state.runState !== 'RUN_STATE_IDLE') {
        die(`Conversation ${conversationId} is busy (${state.runState}). If it is waiting on you, your reply reaches it; otherwise retry once it is idle.`)
    }
    console.error(`conversation ${conversationId}`)
    const before = countUserInputs(readSteps(conversationId))
    await sendFollowUp(server, conversationId, text)
    return waitForReply(server, conversationId, before, parseDuration(opts.timeout))
}

function show(conversationId) {
    const dataDir = [APP_DATA, CLI_DATA].find((dir) => fs.existsSync(transcriptPath(dir, conversationId)))
    if (!dataDir) die(`No Antigravity conversation ${conversationId} on this machine.`)
    return formatConversation(readSteps(conversationId, dataDir))
}

const [command, ...rest] = process.argv.slice(2)
const opts = parseArgs(rest)
if (!command || command === '-h' || command === '--help' || opts.help) {
    console.log(USAGE)
    process.exit(0)
}
if (!['start', 'resume', 'show'].includes(command)) die(`Unknown command "${command}"\n\n${USAGE}`)
const conversationArg = opts.positional[0]
if (command !== 'start' && !conversationArg) die(`${command} needs a CONVERSATION_ID.`)
parseDuration(opts.timeout)

let answer
if (command === 'show') {
    answer = show(conversationArg)
} else {
    const brief = fs.readFileSync(0, 'utf8')
    if (!brief.trim()) die('The brief on stdin is empty.')
    const text = withCaller(brief)
    answer = command === 'start' ? await start(text, opts) : await resume(conversationArg, text, opts)
}
process.stdout.write(answer.endsWith('\n') ? answer : answer + '\n')
