#!/usr/bin/env node

// Runs a delegated Claude Code turn and refuses to resume a session that already
// has a live writer in this container (for example, opened in Claude Desktop).

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const USAGE = `Usage:
  claude-session.mjs start [--name NAME] [--model MODEL] [--effort LEVEL] < brief
  claude-session.mjs resume SESSION_ID [--name NAME] [--model MODEL] [--effort LEVEL] [--tools TOOLS] < follow-up

start and resume print the session id on stderr and Claude's reply on stdout.
On start, --name defaults to the brief's first line.
On resume, exits 1 if another process in this container already holds SESSION_ID.`

function die(message) {
    console.error(message)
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

function findActiveWriterPid(sessionId) {
    if (!fs.existsSync('/proc')) return null
    const selfPid = String(process.pid)
    const target = sessionId.toLowerCase()

    for (const entry of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(entry) || entry === selfPid) continue
        let raw
        try {
            raw = fs.readFileSync(`/proc/${entry}/cmdline`, 'utf8')
        } catch {
            continue
        }
        if (!raw) continue
        const argv = raw.split('\0').filter(Boolean)
        for (let i = 0; i < argv.length; i++) {
            const arg = argv[i]
            for (const prefix of ['--resume=', '--session-id=']) {
                if (arg.startsWith(prefix) && arg.slice(prefix.length).toLowerCase() === target) {
                    return entry
                }
            }
            if ((arg === '--resume' || arg === '--session-id') && i + 1 < argv.length) {
                if (argv[i + 1].toLowerCase() === target) return entry
            }
        }
    }
    return null
}

function parseArgs(argv) {
    const opts = { positional: [] }
    const flags = { '--name': 'name', '--model': 'model', '--effort': 'effort', '--tools': 'tools' }
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (flags[arg]) {
            if (i + 1 >= argv.length) die(`${arg} requires a value.\n\n${USAGE}`)
            opts[flags[arg]] = argv[++i]
        } else if (arg === '-h' || arg === '--help') {
            opts.help = true
        } else if (arg.startsWith('-')) {
            die(`Unknown option ${arg}\n\n${USAGE}`)
        } else {
            opts.positional.push(arg)
        }
    }
    return opts
}

function defaultNameFromBrief(brief) {
    const firstLine = brief.split('\n').find((line) => line.trim()) || ''
    return firstLine.replace(/^#+\s*/, '').trim().slice(0, 120)
}

function runClaude(args, brief) {
    const res = spawnSync('claude', args, {
        input: withCaller(brief),
        env: childEnv(),
        stdio: ['pipe', 'inherit', 'inherit'],
    })
    if (res.error) die(`Could not run claude: ${res.error.message}`)
    if (res.signal) {
        console.error(`claude terminated by signal ${res.signal}`)
        process.exit(1)
    }
    process.exit(res.status ?? 1)
}

const [command, ...rest] = process.argv.slice(2)
const opts = parseArgs(rest)
if (!command || command === '-h' || command === '--help' || opts.help) {
    console.log(USAGE)
    process.exit(0)
}
if (command !== 'start' && command !== 'resume') {
    die(`Unknown command "${command}"\n\n${USAGE}`)
}

const brief = fs.readFileSync(0, 'utf8')
if (!brief.trim()) die('The brief on stdin is empty.')

const args = ['-p', '--dangerously-skip-permissions']
if (opts.model) args.push('--model', opts.model)
if (opts.effort) args.push('--effort', opts.effort)
if (opts.tools) args.push('--tools', opts.tools)

if (command === 'start') {
    const sessionId = crypto.randomUUID()
    const name = opts.name || defaultNameFromBrief(brief)
    if (name) args.push('--name', name)
    args.push('--session-id', sessionId)
    console.error(`session ${sessionId}`)
    runClaude(args, brief)
} else {
    const sessionId = opts.positional[0]
    if (!sessionId) die('resume needs a SESSION_ID.')
    if (!UUID_RE.test(sessionId)) {
        die(`resume requires a UUID SESSION_ID, got "${sessionId}".`)
    }
    const activePid = findActiveWriterPid(sessionId)
    if (activePid !== null) {
        die(
            `Session ${sessionId} already has an active writer (pid ${activePid}). `
            + 'Refusing to resume while another Claude process (such as Claude Desktop) holds this session.'
        )
    }
    if (opts.name) args.push('--name', opts.name)
    args.push('--resume', sessionId)
    console.error(`session ${sessionId}`)
    runClaude(args, brief)
}
