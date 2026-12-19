#!/usr/bin/env node

// Runs a Codex turn through `codex app-server` instead of `codex exec`. The desktop app lists
// only interactive threads, and app-server threads count as interactive; `codex exec` threads don't.

import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const USAGE = `Usage:
  codex-thread.mjs start [--name NAME] [--model M] [--effort E] [--events FILE] < brief
  codex-thread.mjs resume THREAD_ID [--model M] [--effort E] [--events FILE] < follow-up
  codex-thread.mjs show THREAD_ID

start and resume print the thread id on stderr and Codex's final message on stdout.
The thread name defaults to the brief's first line.
show prints each message sent in the thread, with Codex's reply to it.`

// Same effect as `--dangerously-bypass-approvals-and-sandbox`: the container can't start Codex's sandbox.
const FULL_ACCESS = { approvalPolicy: 'never', sandbox: 'danger-full-access' }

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

// ── Transports ──────────────────────────────────────────────────────────────

// Each transport delivers parsed JSON-RPC messages to onMessage and sends with send(msg).

// The desktop app's app-server daemon, reached through its control socket (WebSocket over a Unix socket).
// Going through it means the desktop app and this script share one writer for the thread.
function connectDaemon(socketPath, onMessage) {
    return new Promise((resolve, reject) => {
        const sock = net.connect(socketPath)
        let buf = Buffer.alloc(0)
        let upgraded = false
        let closing = false
        let fragments = []

        function sendFrame(opcode, payload) {
            const mask = crypto.randomBytes(4)
            const n = payload.length
            const header = n < 126 ? Buffer.from([0x80 | opcode, 0x80 | n])
                : n < 65536 ? Buffer.from([0x80 | opcode, 0x80 | 126, n >> 8, n & 0xff])
                    : Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | 127]), bigEndian64(n)])
            const masked = Buffer.from(payload)
            for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4]
            sock.write(Buffer.concat([header, mask, masked]))
        }

        function readFrames() {
            while (buf.length >= 2) {
                const fin = buf[0] & 0x80
                const opcode = buf[0] & 0x0f
                let n = buf[1] & 0x7f
                let offset = 2
                if (n === 126) {
                    if (buf.length < 4) return
                    n = buf.readUInt16BE(2)
                    offset = 4
                } else if (n === 127) {
                    if (buf.length < 10) return
                    n = Number(buf.readBigUInt64BE(2))
                    offset = 10
                }
                const masked = buf[1] & 0x80
                const maskKey = masked ? buf.subarray(offset, offset + 4) : null
                if (masked) offset += 4
                if (buf.length < offset + n) return
                const payload = Buffer.from(buf.subarray(offset, offset + n))
                buf = buf.subarray(offset + n)
                if (maskKey) for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4]

                if (opcode === 0x9) sendFrame(0xa, payload)
                else if (opcode === 0x8) die('The app-server daemon closed the connection.')
                else if (opcode <= 0x2) {
                    fragments.push(payload)
                    if (fin) {
                        onMessage(JSON.parse(Buffer.concat(fragments).toString('utf8')))
                        fragments = []
                    }
                }
            }
        }

        sock.on('error', (err) => (upgraded ? die(`App-server daemon connection failed: ${err.message}`) : reject(err)))
        sock.on('close', () => {
            if (upgraded && !closing) die('The app-server daemon closed the connection.')
        })
        sock.on('connect', () => {
            const key = crypto.randomBytes(16).toString('base64')
            sock.write(`GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
                + `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n\r\n`)
        })
        sock.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk])
            if (!upgraded) {
                const end = buf.indexOf('\r\n\r\n')
                if (end < 0) return
                const status = buf.subarray(0, buf.indexOf('\r\n')).toString()
                if (!status.includes(' 101 ')) return reject(new Error(`WebSocket upgrade refused: ${status}`))
                buf = buf.subarray(end + 4)
                upgraded = true
                resolve({
                    send: (msg) => sendFrame(0x1, Buffer.from(JSON.stringify(msg))),
                    close: () => {
                        closing = true
                        sendFrame(0x8, Buffer.alloc(0))
                        sock.end()
                    },
                })
            }
            readFrames()
        })
    })
}

function bigEndian64(n) {
    const b = Buffer.alloc(8)
    b.writeBigUInt64BE(BigInt(n))
    return b
}

// A private `codex app-server` over stdio, for when the desktop app hasn't started its daemon.
function startStdioServer(onMessage) {
    let closing = false
    const child = spawn('codex', ['app-server'], { env: childEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
    child.on('error', (err) => die(`Could not start codex app-server: ${err.message}`))
    child.on('exit', (code) => {
        if (!closing) die(`codex app-server exited (code ${code}).`)
    })
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
        if (line.trim()) onMessage(JSON.parse(line))
    })
    return {
        send: (msg) => child.stdin.write(JSON.stringify(msg) + '\n'),
        close: () => {
            closing = true
            child.stdin.end()
        },
    }
}

async function openTransport(onMessage) {
    const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
    const socketPath = path.join(codexHome, 'app-server-control', 'app-server-control.sock')
    try {
        return await connectDaemon(socketPath, onMessage)
    } catch {
        return startStdioServer(onMessage)
    }
}

// ── JSON-RPC client ─────────────────────────────────────────────────────────

async function connect(eventsFile) {
    const events = eventsFile ? fs.createWriteStream(eventsFile, { flags: 'a' }) : null
    const pending = new Map()
    const listeners = new Set()
    let nextId = 1

    const transport = await openTransport((msg) => {
        events?.write(JSON.stringify(msg) + '\n')
        if (msg.method && msg.id !== undefined) {
            // Nobody can answer an approval or question here; full access means none should arrive.
            transport.send({ id: msg.id, error: { code: -32601, message: `${msg.method} is not supported by this client` } })
        } else if (msg.method) {
            for (const listener of listeners) listener(msg)
        } else if (pending.has(msg.id)) {
            const { resolve, method } = pending.get(msg.id)
            pending.delete(msg.id)
            if (msg.error) die(`${method} failed: ${msg.error.message}`)
            resolve(msg.result)
        }
    })

    return {
        request(method, params) {
            const id = nextId++
            return new Promise((resolve) => {
                pending.set(id, { resolve, method })
                transport.send({ id, method, params })
            })
        },
        notify: (method, params) => transport.send({ method, params }),
        listen: (listener) => listeners.add(listener),
        close() {
            transport.close()
            events?.end()
        },
    }
}

// Starts the turn and resolves with the last agent message once the turn completes.
function runTurn(client, threadId, text, opts) {
    return new Promise((resolve) => {
        let turnId = null
        let finalText = ''
        client.listen((msg) => {
            const p = msg.params || {}
            if (p.threadId !== threadId) return
            if (msg.method === 'item/completed' && p.item?.type === 'agentMessage') finalText = p.item.text
            // turnId can still be unset when the completion arrives in the same read as the turn/start reply.
            if (msg.method === 'turn/completed' && (turnId === null || p.turn?.id === turnId)) {
                if (p.turn.status !== 'completed') die(`Turn ${p.turn.status}: ${p.turn.error?.message || 'no details'}`)
                const last = (p.turn.items || []).filter((item) => item.type === 'agentMessage').pop()
                resolve(last?.text || finalText)
            }
        })
        const params = { threadId, input: [{ type: 'text', text, text_elements: [] }] }
        if (opts.model) params.model = opts.model
        if (opts.effort) params.effort = opts.effort
        client.request('turn/start', params).then((result) => (turnId = result.turn.id))
    })
}

// Each message sent in the thread, then Codex's final reply to it.
function formatThread(thread) {
    return (thread.turns || []).map((turn) => {
        const items = turn.items || []
        const sent = items.filter((item) => item.type === 'userMessage')
            .flatMap((item) => item.content.filter((part) => part.type === 'text').map((part) => part.text))
            .join('\n').trim()
        const replies = items.filter((item) => item.type === 'agentMessage')
        const reply = (replies.filter((item) => item.phase === 'final_answer').pop() || replies.pop())?.text
        const status = turn.status === 'completed' ? '' : ` (${turn.status})`
        return `## Sent\n\n${sent}\n\n## Codex${status}\n\n${reply?.trim() || '(no reply)'}\n`
    }).join('\n')
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
    const opts = { positional: [] }
    const flags = { '--name': 'name', '--model': 'model', '--effort': 'effort', '--events': 'events' }
    for (let i = 0; i < argv.length; i++) {
        if (flags[argv[i]]) opts[flags[argv[i]]] = argv[++i]
        else if (argv[i] === '-h' || argv[i] === '--help') opts.help = true
        else if (argv[i].startsWith('-')) die(`Unknown option ${argv[i]}\n\n${USAGE}`)
        else opts.positional.push(argv[i])
    }
    return opts
}

const [command, ...rest] = process.argv.slice(2)
const opts = parseArgs(rest)
if (!command || command === '-h' || command === '--help' || opts.help) {
    console.log(USAGE)
    process.exit(0)
}
if (!['start', 'resume', 'show'].includes(command)) die(`Unknown command "${command}"\n\n${USAGE}`)
const threadArg = opts.positional[0]
if (command !== 'start' && !threadArg) die(`${command} needs a THREAD_ID.`)

const text = command === 'show' ? '' : fs.readFileSync(0, 'utf8')
if (command !== 'show' && !text.trim()) die('The brief on stdin is empty.')

const client = await connect(opts.events)
await client.request('initialize', {
    clientInfo: { name: 'codex_delegate', title: 'Codex delegation', version: '1' },
    capabilities: { experimentalApi: true },
})
client.notify('initialized')

let answer
if (command === 'show') {
    const { thread } = await client.request('thread/read', { threadId: threadArg, includeTurns: true })
    answer = formatThread(thread)
} else {
    let threadId = threadArg
    if (command === 'start') {
        const params = { cwd: process.cwd(), ...FULL_ACCESS }
        if (opts.model) params.model = opts.model
        threadId = (await client.request('thread/start', params)).thread.id
        const name = (opts.name || text.split('\n').find((line) => line.trim()) || '').replace(/^#+\s*/, '').trim()
        if (name) await client.request('thread/name/set', { threadId, name: name.slice(0, 120) })
    } else {
        // A turn sent to a busy thread joins the turn already running. If that turn is waiting on
        // this script's caller, each would wait for the other forever.
        const { thread } = await client.request('thread/read', { threadId, includeTurns: false })
        if (thread.status?.type === 'active') {
            die(`Thread ${threadId} is busy with a turn. If it is waiting on you, your reply reaches it; otherwise retry once it is idle.`)
        }
        await client.request('thread/resume', { threadId, excludeTurns: true, ...FULL_ACCESS })
    }
    console.error(`thread ${threadId}`)
    answer = await runTurn(client, threadId, withCaller(text), opts)
}
client.close()
process.stdout.write(answer.endsWith('\n') || !answer ? answer : answer + '\n', () => process.exit(0))
