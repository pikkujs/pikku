#!/usr/bin/env node
// A stand-in for the pi CLI in `-p --mode json` for piAgent tests. It never calls a model.
//
// Sessions are kept like pi keeps them: `<session-dir>/<stamp>_<id>.jsonl`, a `session` header line
// (id, cwd) and then one line per entry. A session holding a `corrupt` entry cannot be loaded.
//
// What a call does comes from FAKE_PI_SCRIPT, a JSON file holding one step per call (the call
// number is the count of lines already in FAKE_PI_LOG), or from a `[[fake:<mode>]]` marker in the
// message. Each call appends one JSON line to FAKE_PI_LOG with what it received.
//
// A step: { mode, run?: shell command, writes?: { path: content }, commit?: subject, usage?: [{ input, output, cost }],
//           code?, error?, stderr?, child?, say? }
//             `ask` (rpc) raises an extension dialog per method and waits for each answer;
//             `dieOnSteer` with `awaitSteer` exits 1 once the steer is acknowledged
//   ok        runs `run` (sh -c, in its cwd), writes and commits, prints a turn as JSONL, exits 0 (or `code`)
//             `say` is the text of its last assistant message ('working' when unset)
//   exit      prints `stderr` and exits `code` (default 1)
//   error     prints a turn whose last assistant message ends with stopReason error, `error` as its
//             message, and exits 0, as pi does in json mode
//   hang      prints `stderr` if given, then silent forever; with `child`, starts a child in its process group first
//   tool-hang starts a tool and never ends it
//   chatter   prints a line every 50 ms forever
//
// In `--mode rpc` the message is the first `prompt` command on stdin; every later one is a steer, answered
// at once and kept. A step with `awaitSteer` holds its turn until one arrives. The run ends with
// `agent_settled`, and the process exits when stdin closes. `--fork <file>` copies that session's
// entries into the new one.
//
// `auth check --provider <p> --model <m> --json [--no-refresh]` prints the JSON in the file FAKE_PI_AUTH
// (`{ "status": "ready" }` when unset; a `code` field there is its exit code) and appends what it
// was asked to FAKE_PI_AUTH_LOG.
import { spawn } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const argv = process.argv.slice(2)

if (argv[0] === 'auth' && argv[1] === 'check') {
  const value = (name) => {
    const at = argv.indexOf(name)
    return at < 0 ? null : argv[at + 1]
  }
  const answer = process.env.FAKE_PI_AUTH
    ? JSON.parse(readFileSync(process.env.FAKE_PI_AUTH, 'utf8'))
    : { status: 'ready' }
  if (process.env.FAKE_PI_AUTH_LOG)
    appendFileSync(
      process.env.FAKE_PI_AUTH_LOG,
      `${JSON.stringify({
        provider: value('--provider'),
        model: value('--model'),
        json: argv.includes('--json'),
        noRefresh: argv.includes('--no-refresh'),
      })}\n`
    )
  const { code = 0, ...printed } = answer
  process.stdout.write(`${JSON.stringify(printed)}\n`)
  process.exit(code)
}
const flags = {}
const positional = []
const VALUED = new Set([
  '--mode',
  '--session-id',
  '--session-dir',
  '--provider',
  '--model',
  '--tools',
  '--skill',
  '--append-system-prompt',
  '-e',
  '--fork',
])
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i]
  if (VALUED.has(arg)) {
    ;(flags[arg] ??= []).push(argv[++i])
  } else if (arg.startsWith('-') && !arg.startsWith('---')) {
    flags[arg] = [true]
  } else positional.push(arg)
}
const one = (name) => flags[name]?.[0]

const fail = (message, code = 2) => {
  process.stderr.write(`${message}\n`)
  process.exit(code)
}
for (const required of [
  '--mode',
  '--session-id',
  '--session-dir',
  '--provider',
  '--model',
])
  if (!one(required)) fail(`fake-pi: ${required} is required`)
const rpc = one('--mode') === 'rpc'
if (!rpc && one('--mode') !== 'json') fail('fake-pi: only --mode json or rpc')
if (!rpc && !flags['-p'] && !flags['--print']) fail('fake-pi: only -p')

const files = positional
  .filter((arg) => arg.startsWith('@'))
  .map((a) => a.slice(1))
const steers = []
let onSteer = () => {}
const dialogs = new Map()
let inputClosed
const closed = new Promise((done) => (inputClosed = done))
let first
const prompted = new Promise((done) => (first = done))
if (rpc) {
  let rest = ''
  let started = false
  process.stdin.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    for (const line of lines) {
      const command = JSON.parse(line)
      const reply = (disposition) =>
        process.stdout.write(
          `${JSON.stringify({ type: 'response', id: command.id, command: command.type, success: true, data: { disposition } })}\n`
        )
      if (command.type === 'extension_ui_response') {
        dialogs.get(command.id)?.(command)
        continue
      }
      if (command.type !== 'prompt') reply('handled')
      else if (!started) {
        started = true
        reply('started')
        first(command)
      } else {
        steers.push(command.message)
        reply('queued')
        onSteer()
      }
    }
  })
  process.stdin.on('end', () => inputClosed())
}
const promptCommand = rpc ? await prompted : undefined
const message = rpc
  ? promptCommand.message
  : positional.filter((arg) => !arg.startsWith('@')).join('\n')
const sessionId = one('--session-id')
const sessionDir = one('--session-dir')
const cwd = process.cwd()

const findSession = () => {
  if (!existsSync(sessionDir)) return undefined
  for (const file of readdirSync(sessionDir)) {
    if (!file.endsWith('.jsonl')) continue
    const path = join(sessionDir, file)
    try {
      const header = JSON.parse(readFileSync(path, 'utf8').split('\n')[0])
      if (
        header.type === 'session' &&
        header.id === sessionId &&
        resolve(header.cwd) === resolve(cwd)
      )
        return path
    } catch {
      // not a session
    }
  }
  return undefined
}

let sessionFile = findSession()
let history = []
if (sessionFile) {
  const entries = readFileSync(sessionFile, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  if (entries.some((entry) => entry.type === 'corrupt'))
    fail(`Error: Failed to load session ${sessionFile}: corrupt entry`, 1)
  history = entries
    .filter(
      (entry) => entry.type === 'message' && entry.message.role === 'user'
    )
    .map((entry) => entry.message.content)
} else {
  let copied = []
  if (one('--fork')) {
    if (!existsSync(one('--fork')))
      fail(`Error: No session found matching '${one('--fork')}'`, 1)
    copied = readFileSync(one('--fork'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(1)
    history = copied
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.message?.role === 'user')
      .map((entry) => entry.message.content)
  } else
    process.stderr.write(
      `Warning: No project session found with id '${sessionId}'; creating a new session with that id.\n`
    )
  mkdirSync(sessionDir, { recursive: true })
  sessionFile = join(sessionDir, `2026-11-23T00-00-00-000Z_${sessionId}.jsonl`)
  writeFileSync(
    sessionFile,
    [
      JSON.stringify({ type: 'session', version: 3, id: sessionId, cwd }),
      ...copied,
    ].join('\n') + '\n'
  )
}
appendFileSync(
  sessionFile,
  `${JSON.stringify({ type: 'message', message: { role: 'user', content: message } })}\n`
)

const log = process.env.FAKE_PI_LOG
let call = 0
if (log && existsSync(log))
  call = readFileSync(log, 'utf8').split('\n').filter(Boolean).length
let step = {}
if (process.env.FAKE_PI_SCRIPT)
  step =
    JSON.parse(readFileSync(process.env.FAKE_PI_SCRIPT, 'utf8'))[call] ?? {}
const marker = /\[\[fake:([a-z-]+)\]\]/.exec(message)
if (marker) step = { ...step, mode: marker[1] }
const mode = step.mode ?? 'ok'

if (log) {
  mkdirSync(dirname(log), { recursive: true })
  appendFileSync(
    log,
    `${JSON.stringify({
      call,
      pid: process.pid,
      cwd,
      sessionId,
      sessionDir,
      provider: one('--provider'),
      model: one('--model'),
      tools: one('--tools') ?? null,
      skills: flags['--skill'] ?? [],
      systemPrompt: one('--append-system-prompt') ?? null,
      flags: Object.keys(flags).sort(),
      files,
      images: promptCommand?.images?.map((image) => image.mimeType) ?? [],
      fork: one('--fork') ?? null,
      message,
      history,
      envKeys: Object.keys(process.env).sort(),
    })}\n`
  )
}

const print = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)
const assistant = (usage, extra = {}) => ({
  type: 'message_end',
  message: {
    role: 'assistant',
    content: [{ type: 'text', text: 'working' }],
    usage: {
      input: usage.input ?? 0,
      output: usage.output ?? 0,
      cacheRead: usage.cacheRead ?? 0,
      cacheWrite: 0,
      totalTokens: (usage.input ?? 0) + (usage.output ?? 0),
      cost: { total: usage.cost ?? 0 },
    },
    stopReason: 'stop',
    ...extra,
  },
})

const git = (...args) =>
  new Promise((done) => {
    const child = spawn('git', args, {
      cwd,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.once('close', (code) =>
      code === 0 ? done() : fail(`fake-pi: git ${args.join(' ')}: ${stderr}`, 1)
    )
  })

print({ type: 'session', version: 3, id: sessionId, cwd })
print({ type: 'agent_start' })

switch (mode) {
  case 'ok': {
    print({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'write' })
    if (step.awaitSteer && !steers.length)
      await new Promise((done) => (onSteer = done))
    if (steers.length) step = { ...step, say: `heard: ${steers.join(' | ')}` }
    // killed with the steer acknowledged but not yet worked on
    if (step.dieOnSteer) process.exit(1)
    if (step.ask) {
      const answers = []
      for (const method of step.ask) {
        const id = `ui-${method}`
        const answer = new Promise((done) => dialogs.set(id, done))
        print({ type: 'extension_ui_request', id, method, title: 'sure?' })
        if (['select', 'confirm', 'input', 'editor'].includes(method))
          answers.push(await answer)
      }
      step = {
        ...step,
        say: `answers: ${answers.map((a) => `${a.id}:${a.cancelled}`).join(' ')}`,
      }
    }
    if (step.run)
      await new Promise((done) =>
        spawn('sh', ['-c', step.run], { cwd, stdio: 'ignore' }).once(
          'close',
          done
        )
      )
    for (const [path, content] of Object.entries(step.writes ?? {})) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true })
      writeFileSync(join(cwd, path), content)
    }
    print({ type: 'tool_execution_end', toolCallId: 't1', isError: false })
    if (step.commit) {
      await git('add', '-A')
      await git('commit', '-q', '-m', step.commit)
    }
    const usages = step.usage ?? [{ input: 10, output: 2 }]
    usages.forEach((usage, i) =>
      print(
        assistant(
          usage,
          step.say !== undefined && i === usages.length - 1
            ? { content: [{ type: 'text', text: step.say }] }
            : {}
        )
      )
    )
    // a dev server left running in Pi's group, still holding its output
    if (step.linger)
      spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        stdio: ['ignore', 'inherit', 'inherit'],
      }).unref()
    print({ type: 'agent_end' })
    if (rpc) {
      print({ type: 'agent_settled' })
      await closed
    }
    process.exit(step.code ?? 0)
  }
  case 'exit':
    process.stderr.write(`${step.stderr ?? 'fake-pi: failed'}\n`)
    process.exit(step.code ?? 1)
  case 'error':
    print(assistant({ input: 5, output: 0 }))
    print(
      assistant(
        {},
        {
          stopReason: 'error',
          errorMessage: step.error ?? 'model error',
          content: [],
        }
      )
    )
    print({ type: 'agent_end' })
    process.exit(0)
  case 'hang':
    if (step.stderr) process.stderr.write(`${step.stderr}\n`)
    if (step.child) {
      const child = spawn(
        process.execPath,
        ['-e', 'setInterval(() => {}, 1000)'],
        {
          stdio: 'ignore',
        }
      )
      if (process.env.FAKE_PI_PIDS)
        writeFileSync(
          process.env.FAKE_PI_PIDS,
          JSON.stringify([process.pid, child.pid])
        )
    }
    setInterval(() => {}, 1000)
    break
  case 'tool-hang':
    print({
      type: 'tool_execution_start',
      toolCallId: 'slow',
      toolName: 'bash',
    })
    setInterval(() => {}, 1000)
    break
  case 'chatter':
    setInterval(() => print({ type: 'message_update' }), 50)
    break
  default:
    fail(`fake-pi: unknown mode ${mode}`)
}
