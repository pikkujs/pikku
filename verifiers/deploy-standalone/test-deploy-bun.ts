/**
 * Offline verifier for the Standalone deploy pipeline — bun runtime.
 *
 * Runs `pikku deploy plan --provider standalone`, asserts the
 * generated entry targets PikkuBunServer (not the node http server), then
 * applies the plan with the standalone adapter and hits the executable’s endpoints.
 *
 * The compile + runtime checks are skipped (not failed) when `bun` is not on
 * PATH, so the entry-generation assertions still run on a bun-less host.
 */

import { randomBytes } from 'node:crypto'
import { execFileSync, spawn } from 'child_process'
import { execCli } from '../exec-cli.js'
import {
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  mkdirSync,
  statSync,
  rmSync,
} from 'fs'
import { createServer as createHttpServer } from 'http'
import { connect, createServer } from 'net'
import { decodeTraces } from '@pikku/test'
import { join } from 'path'

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      if (typeof address === 'object' && address) {
        probe.close(() => resolve(address.port))
      } else {
        probe.close(() => reject(new Error('Could not allocate a free port')))
      }
    })
  })
}

const FUNCTIONS_DIR = join(process.cwd(), '..', '..', 'recipes', 'functions')
const REPO_ROOT = join(process.cwd(), '..', '..')
const PIKKU_BIN = join(REPO_ROOT, 'packages', 'cli', 'dist', 'bin', 'pikku.js')
const DEPLOY_DIR = join(FUNCTIONS_DIR, '.deploy', 'standalone')

function hasBun(): boolean {
  try {
    execFileSync('bun', ['--version'], { stdio: 'pipe' })
    return true
  } catch {
    return false
  }
}

const BUN_AVAILABLE = hasBun()

const CONFIG_FILE = join(FUNCTIONS_DIR, 'pikku.config.json')

/**
 * Every check below names a unit after the function it holds, which only works
 * while a unit holds a single function. The default grouping strategy puts
 * every function that builds the same services in one unit, so this verifier
 * pins one-per-function; how units are partitioned is verifiers/deploy-grouping's
 * subject.
 */
const originalConfig = readFileSync(CONFIG_FILE, 'utf-8')
const restoreConfig = () => writeFileSync(CONFIG_FILE, originalConfig)
process.on('exit', restoreConfig)
process.on('SIGINT', () => {
  restoreConfig()
  process.exit(130)
})
// A signalled exit never emits 'exit', so the restore has to be hung off each
// signal by hand — a killed verifier that skipped it would leave the shared
// template config pinned to 'function' and quietly change what every later
// verifier builds.
process.on('SIGTERM', () => {
  restoreConfig()
  process.exit(143)
})
const pinnedConfig = JSON.parse(originalConfig)
// The app's own serverLifecycle is swapped for one that logs to a file, so the
// order of its hooks can be read back from the compiled binary. Restored on
// exit like the config.
const LIFECYCLE_FILE = join(FUNCTIONS_DIR, 'src', 'lifecycle.ts')
const originalLifecycle = readFileSync(LIFECYCLE_FILE, 'utf-8')
const restoreLifecycle = () => writeFileSync(LIFECYCLE_FILE, originalLifecycle)
process.on('exit', restoreLifecycle)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    restoreLifecycle()
    restoreConfig()
    process.exit(130)
  })
}
writeFileSync(
  LIFECYCLE_FILE,
  `import { appendFileSync } from 'node:fs'
import { pikkuServerLifecycle } from '#pikku/setup'

const log = (line: string) => {
  const file = process.env.PIKKU_HOOK_LOG
  if (file) appendFileSync(file, line + '\\n')
}

export const lifecycle = pikkuServerLifecycle({
  beforeStart: () => log('app:beforeStart'),
  afterStart: () => log('app:afterStart'),
  beforeStop: () => log('app:beforeStop'),
  afterStop: () => log('app:afterStop'),
})
`
)
// The app names its own listen address, so a binary run without HOST has to
// bind it rather than every interface.
const APP_CONFIG_FILE = join(FUNCTIONS_DIR, 'src', 'config.ts')
const originalAppConfig = readFileSync(APP_CONFIG_FILE, 'utf-8')
const patchedAppConfig = originalAppConfig.replace(
  "awsRegion: 'us-east-1',",
  "awsRegion: 'us-east-1',\n    hostname: '127.0.0.1',"
)
if (patchedAppConfig === originalAppConfig)
  throw new Error(`Could not set a hostname in ${APP_CONFIG_FILE}`)
const restoreAppConfig = () => writeFileSync(APP_CONFIG_FILE, originalAppConfig)
process.on('exit', restoreAppConfig)
writeFileSync(APP_CONFIG_FILE, patchedAppConfig)
pinnedConfig.content = { buckets: ['documents'] }
// The frontend already owns /assets.
pinnedConfig.backends.app.content = {
  buckets: ['documents'],
  assetUrlPrefix: '/documents',
}
pinnedConfig.backends.app.deploy = {
  ...pinnedConfig.backends.app.deploy,
  grouping: { strategy: 'function' },
}
// A server-rendered frontend, laid out as TanStack Start builds one.
const SSR_FIXTURE_DIR = join(FUNCTIONS_DIR, '.ssr-fixture')
const restoreSsrFixture = () =>
  rmSync(SSR_FIXTURE_DIR, { recursive: true, force: true })
process.on('exit', restoreSsrFixture)
mkdirSync(join(SSR_FIXTURE_DIR, 'dist', 'client', 'assets'), {
  recursive: true,
})
mkdirSync(join(SSR_FIXTURE_DIR, 'dist', 'server'), { recursive: true })
writeFileSync(
  join(SSR_FIXTURE_DIR, 'dist', 'client', 'assets', 'app.js'),
  'console.log("hydrate")'
)
writeFileSync(
  join(SSR_FIXTURE_DIR, 'dist', 'server', 'server.js'),
  `export default {
  fetch: (request) =>
    new Response('<h1>rendered ' + new URL(request.url).pathname + '</h1>', {
      headers: { 'content-type': 'text/html' },
    }),
}
`
)
pinnedConfig.frontends = {
  web: { cwd: '.ssr-fixture', kind: 'ssr', serve: true },
}
writeFileSync(CONFIG_FILE, JSON.stringify(pinnedConfig, null, 2))

console.log(
  'Setting up: running pikku codegen + deploy plan (standalone, bun)...'
)
rmSync(join(FUNCTIONS_DIR, '.deploy'), { recursive: true, force: true })
rmSync(join(FUNCTIONS_DIR, 'src', 'scaffold'), {
  recursive: true,
  force: true,
})
execCli(`node ${PIKKU_BIN}`, {
  cwd: FUNCTIONS_DIR,
  stdio: 'pipe',
  timeout: 60_000,
})
execCli(
  `node ${PIKKU_BIN} deploy plan --provider standalone --result-file .deploy/standalone/plan-result.json`,
  {
    cwd: FUNCTIONS_DIR,
    timeout: 300_000,
  }
)
console.log('Setup complete.\n')

function readText(path: string): string {
  return readFileSync(path, 'utf-8')
}
function getUnitDirs(): string[] {
  if (!existsSync(DEPLOY_DIR)) return []
  return readdirSync(DEPLOY_DIR).filter((d) => {
    const p = join(DEPLOY_DIR, d)
    return statSync(p).isDirectory() && existsSync(join(p, 'bundle.js'))
  })
}

let failures = 0
const results: Array<{ name: string; passed: boolean; error?: string }> = []
async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    results.push({ name, passed: true })
  } catch (e) {
    failures++
    results.push({ name, passed: false, error: (e as Error).message })
  }
}

const unitDirs = getUnitDirs()
const unitName = unitDirs[0]

await check('exactly 1 unit (singleUnit mode)', () => {
  if (unitDirs.length !== 1)
    throw new Error(
      `Expected 1, got ${unitDirs.length}: ${unitDirs.join(', ')}`
    )
})

// --- Entry targets the bun server, not the node http server ---
await check('entry: PikkuBunServer (not PikkuNodeHTTPServer)', () => {
  const e = readText(join(DEPLOY_DIR, unitName, 'entry.ts'))
  if (!e.includes('PikkuBunServer'))
    throw new Error(
      'Missing PikkuBunServer — the entry does not use the bun server'
    )
  if (e.includes('PikkuNodeHTTPServer'))
    throw new Error('Unexpected PikkuNodeHTTPServer in bun entry')
})
await check("entry: imports '@pikku/bun-server'", () => {
  const e = readText(join(DEPLOY_DIR, unitName, 'entry.ts'))
  if (!e.includes("from '@pikku/bun-server'"))
    throw new Error('Missing @pikku/bun-server import')
})
await check('entry: local content resolves its signing key at startup', () => {
  const entry = readText(join(DEPLOY_DIR, unitName, 'entry.ts'))
  if (
    !entry.includes('PIKKU_CONTENT_SIGNING_KEY') ||
    !entry.includes('localContent: __pikkuLocalContent')
  )
    throw new Error('Missing local content signing in the generated server')
})
await check('entry: no node ws wiring (native bun websockets)', () => {
  const e = readText(join(DEPLOY_DIR, unitName, 'entry.ts'))
  if (e.includes("from 'ws'") || e.includes('WebSocketServer'))
    throw new Error('bun entry should not wire the node ws package')
})
await check('entry: bootstrap import + main()', () => {
  const e = readText(join(DEPLOY_DIR, unitName, 'entry.ts'))
  if (!e.includes('pikku-bootstrap.gen')) throw new Error('Missing bootstrap')
  if (!e.includes('async function main')) throw new Error('Missing main()')
  if (!e.includes('enableExitOnSignals'))
    throw new Error('Missing graceful shutdown')
})

// ---------------------------------------------------------------------------
// Compile to a single executable with bun, then hit endpoints.
// ---------------------------------------------------------------------------

const port = await getFreePort()
// Probe over loopback; binding stays 0.0.0.0 (HOST below) but fetching
// 0.0.0.0 as a client target is unreliable on macOS/Windows.
const clientHost = '127.0.0.1'
const binaryPath = join(DEPLOY_DIR, unitName + '-dist', unitName)

let serverProc: ReturnType<typeof spawn> | null = null

const HOOK_LOG = join(DEPLOY_DIR, 'hook-order.log')
const readHookLog = (): string[] =>
  existsSync(HOOK_LOG)
    ? readFileSync(HOOK_LOG, 'utf-8').trim().split('\n').filter(Boolean)
    : []

async function stopBinary() {
  const proc = serverProc
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
  const closed = new Promise<void>((resolve) =>
    proc.once('close', () => resolve())
  )
  proc.kill('SIGKILL')
  await closed
}

async function startBinary(): Promise<void> {
  rmSync(HOOK_LOG, { force: true })
  const proc = spawn(binaryPath, [], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '0.0.0.0',
      PIKKU_HOOK_LOG: HOOK_LOG,
    },
    stdio: 'pipe',
    cwd: join(DEPLOY_DIR, unitName),
  })
  // Track immediately so cleanup can always kill it, even on a start timeout.
  serverProc = proc

  // Both streams, and the whole tail rather than one line. A bun crash ends
  // with its own version banner (`Bun v1.4.0 (Linux x64)`), so reporting only
  // the LAST line threw away every crash this check exists to surface and left
  // CI saying nothing but the bun version.
  let stderr = ''
  let stdout = ''
  proc.stderr?.on('data', (d) => {
    stderr += d.toString()
  })
  proc.stdout?.on('data', (d) => {
    stdout += d.toString()
  })
  const output = () => {
    const text = [stderr, stdout]
      .map((s) => s.trim())
      .filter(Boolean)
      .join('\n')
    if (!text) return ''
    return `:\n${text
      .split('\n')
      .slice(-30)
      .map((l) => `      ${l}`)
      .join('\n')}`
  }

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      clearInterval(interval)
      reject(new Error(`Binary start timeout (10s)${output()}`))
    }, 10000)
    proc.on('exit', (code) => {
      clearInterval(interval)
      clearTimeout(timeout)
      reject(new Error(`Binary exited early (code ${code})${output()}`))
    })
    // Readiness = the server is listening (any HTTP response), independent of
    // auth/DB so the probe doesn't hang when a request happens to 500.
    const interval = setInterval(() => {
      ;(async () => {
        try {
          await fetch(`http://${clientHost}:${port}/todos`)
          clearInterval(interval)
          clearTimeout(timeout)
          resolve()
        } catch {
          /* not listening yet */
        }
      })().catch((error) => {
        console.error(error)
      })
    }, 200)
  })
}

/**
 * Runs the compiled binary with extra env on its own port, until it exits by
 * itself (a startup failure) or, with `stopWithSigterm`, once it is serving
 * and has been sent SIGTERM.
 */
async function runToExit(
  env: Record<string, string>,
  options: { stopWithSigterm?: boolean } = {}
): Promise<{ code: number | null; output: string }> {
  rmSync(HOOK_LOG, { force: true })
  const ownPort = await getFreePort()
  const proc = spawn(binaryPath, [], {
    env: {
      ...process.env,
      PORT: String(ownPort),
      HOST: '0.0.0.0',
      PIKKU_HOOK_LOG: HOOK_LOG,
      ...env,
    },
    stdio: 'pipe',
    cwd: join(DEPLOY_DIR, unitName),
  })
  let output = ''
  proc.stdout?.on('data', (d) => (output += d.toString()))
  proc.stderr?.on('data', (d) => (output += d.toString()))
  const exited = new Promise<number | null>((resolve) =>
    proc.on('exit', resolve)
  )
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 20_000)
  if (options.stopWithSigterm) {
    for (let i = 0; i < 100 && !readHookLog().includes('app:afterStart'); i++)
      await new Promise((r) => setTimeout(r, 100))
    proc.kill('SIGTERM')
  }
  const code = await exited
  clearTimeout(deadline)
  return { code, output }
}

if (!BUN_AVAILABLE) {
  console.log('bun not found on PATH — skipping compile + runtime checks.\n')
} else {
  await check(
    'compile: applying the standalone plan produces an executable',
    () => {
      execCli(
        `node ${PIKKU_BIN} deploy apply --provider standalone --from-plan`,
        {
          cwd: FUNCTIONS_DIR,
          timeout: 300_000,
        }
      )
      if (!existsSync(binaryPath)) throw new Error('No binary emitted')
      const s = statSync(binaryPath)
      if (s.size < 1024 * 1024)
        throw new Error(`Binary too small: ${(s.size / 1024).toFixed(0)}KB`)
    }
  )

  if (existsSync(binaryPath)) {
    process.env.PIKKU_DATA_DIR = join(DEPLOY_DIR, 'data')
    process.env.PIKKU_CONTENT_SIGNING_KEY =
      randomBytes(32).toString('base64url')
    await check('runtime: missing content key stops startup', async () => {
      const result = await runToExit({ PIKKU_CONTENT_SIGNING_KEY: '' })
      if (
        result.code !== 1 ||
        !result.output.includes('PIKKU_CONTENT_SIGNING_KEY')
      )
        throw new Error(
          'A standalone content server must require its signing key'
        )
    })
    try {
      await startBinary()

      await check('runtime: GET /todos returns array', async () => {
        const res = await fetch(`http://${clientHost}:${port}/todos`)
        if (!res.ok) throw new Error(`Status ${res.status}`)
        const body = (await res.json()) as Record<string, unknown>
        if (!body.todos)
          throw new Error(`Missing todos: ${JSON.stringify(body)}`)
      })

      await check(
        'runtime: validation keeps the public error name',
        async () => {
          const res = await fetch(`http://${clientHost}:${port}/todos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          })
          const body = (await res.json()) as { name?: string }
          if (res.status !== 422 || body.name !== 'UnprocessableContentError') {
            throw new Error(
              `Unexpected error ${res.status}: ${JSON.stringify(body)}`
            )
          }
        }
      )

      await check('runtime: POST /rpc/greet returns greeting', async () => {
        const res = await fetch(`http://${clientHost}:${port}/rpc/greet`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rpcName: 'greet',
            data: { name: 'BunVerifier' },
          }),
        })
        if (!res.ok)
          throw new Error(`Status ${res.status}: ${await res.text()}`)
        const body = (await res.json()) as Record<string, unknown>
        if (
          typeof body.message !== 'string' ||
          !body.message.includes('BunVerifier')
        ) {
          throw new Error(`Unexpected response: ${JSON.stringify(body)}`)
        }
      })

      await check('runtime: an unclaimed path is server-rendered', async () => {
        const res = await fetch(`http://${clientHost}:${port}/dashboard`)
        const body = await res.text()
        if (body !== '<h1>rendered /dashboard</h1>')
          throw new Error(`Unexpected response ${res.status}: ${body}`)
      })

      await check('runtime: an embedded client asset is served', async () => {
        const res = await fetch(`http://${clientHost}:${port}/assets/app.js`)
        const body = await res.text()
        if (body !== 'console.log("hydrate")')
          throw new Error(`Unexpected response ${res.status}: ${body}`)
      })

      await check('runtime: /api/todos reaches the backend', async () => {
        const res = await fetch(`http://${clientHost}:${port}/api/todos`)
        const body = (await res.json()) as Record<string, unknown>
        if (!body.todos)
          throw new Error(`Missing todos: ${JSON.stringify(body)}`)
      })

      // Cross-transport broadcast: an HTTP request publishes to a topic, and a
      // WebSocket client subscribed to that topic must receive it. This only
      // works if the function-side publisher and the bun-server sockets share ONE
      // hub — the distributor the host installed before the services.
      await check(
        'runtime: WS broadcast — HTTP publish reaches subscribed socket',
        async () => {
          const title = `BUN_BROADCAST_${port}`
          const ws = new WebSocket(`ws://${clientHost}:${port}/`)
          const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
          try {
            await new Promise<void>((resolve, reject) => {
              const t = setTimeout(
                () => reject(new Error('WS open timeout (5s)')),
                5000
              )
              ws.onopen = () => {
                clearTimeout(t)
                resolve()
              }
              ws.onerror = () => {
                clearTimeout(t)
                reject(new Error('WS connection error'))
              }
            })

            const broadcast = new Promise<void>((resolve, reject) => {
              const t = setTimeout(
                () => reject(new Error('No broadcast received (5s)')),
                5000
              )
              ws.onmessage = (e) => {
                const data = typeof e.data === 'string' ? e.data : ''
                if (data.includes(title)) {
                  clearTimeout(t)
                  resolve()
                }
              }
            })

            // the subscribe function requires a session on this channel
            ws.send(
              JSON.stringify({
                action: 'auth',
                username: 'demo',
                password: 'test',
              })
            )
            await sleep(300)
            // the subscribe function (recipes/functions) picks the topic:
            // `created` -> `todo-created`, which createTodo publishes to
            ws.send(JSON.stringify({ action: 'subscribe', topic: 'created' }))
            await sleep(300)

            const res = await fetch(`http://${clientHost}:${port}/todos`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ title, priority: 'low', tags: [] }),
            })
            if (!res.ok) throw new Error(`POST /todos status ${res.status}`)

            await broadcast
          } finally {
            try {
              ws.close()
            } catch {
              /* ignore */
            }
          }
        }
      )

      // The Upgrade header token is case-insensitive (RFC 6455 §4.2.1). A raw
      // handshake with `Upgrade: WebSocket` must still switch protocols — the
      // ws-library test above only exercises the lowercase form clients send.
      await check(
        'runtime: WS upgrade with capitalized Upgrade header (101)',
        async () => {
          const statusLine = await new Promise<string>((resolve, reject) => {
            const socket = connect(port, clientHost, () => {
              socket.write(
                [
                  'GET / HTTP/1.1',
                  `Host: ${clientHost}:${port}`,
                  'Upgrade: WebSocket',
                  'Connection: Upgrade',
                  'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
                  'Sec-WebSocket-Version: 13',
                  '',
                  '',
                ].join('\r\n')
              )
            })
            const timer = setTimeout(() => {
              socket.destroy()
              reject(new Error('Raw upgrade timeout (5s)'))
            }, 5000)
            socket.once('data', (d) => {
              clearTimeout(timer)
              socket.destroy()
              resolve(d.toString().split('\r\n')[0] ?? '')
            })
            socket.once('error', (e) => {
              clearTimeout(timer)
              reject(e)
            })
          })
          if (!statusLine.includes('101')) {
            throw new Error(
              `Expected 101 Switching Protocols, got: ${statusLine}`
            )
          }
        }
      )

      await check('runtime: the app lifecycle runs at startup', async () => {
        for (
          let i = 0;
          i < 50 && !readHookLog().includes('app:afterStart');
          i++
        )
          await new Promise((r) => setTimeout(r, 100))
        const expected = ['app:beforeStart', 'app:afterStart']
        if (JSON.stringify(readHookLog()) !== JSON.stringify(expected))
          throw new Error(`got ${JSON.stringify(readHookLog())}`)
      })

      await check(
        'runtime: SIGTERM runs beforeStop, then afterStop',
        async () => {
          const proc = serverProc!
          const exited = new Promise<number | null>((resolve) =>
            proc.on('exit', resolve)
          )
          proc.kill('SIGTERM')
          await exited
          const expected = [
            'app:beforeStart',
            'app:afterStart',
            'app:beforeStop',
            'app:afterStop',
          ]
          if (JSON.stringify(readHookLog()) !== JSON.stringify(expected))
            throw new Error(`got ${JSON.stringify(readHookLog())}`)
        }
      )

      await check(
        "runtime: without HOST the binary binds the app's configured hostname only",
        async () => {
          const ownPort = await getFreePort()
          const env: NodeJS.ProcessEnv = {
            ...process.env,
            PORT: String(ownPort),
          }
          delete env.HOST
          const proc = spawn(binaryPath, [], {
            env,
            stdio: 'pipe',
            cwd: join(DEPLOY_DIR, unitName),
          })
          let output = ''
          proc.stdout?.on('data', (d) => (output += d.toString()))
          proc.stderr?.on('data', (d) => (output += d.toString()))
          const exited = new Promise((r) => proc.on('exit', r))
          const accepts = (host: string) =>
            new Promise<boolean>((resolve) => {
              const socket = connect(ownPort, host)
              socket.setTimeout(2000, () => {
                socket.destroy()
                resolve(false)
              })
              socket.once('connect', () => {
                socket.destroy()
                resolve(true)
              })
              socket.once('error', () => resolve(false))
            })
          try {
            for (let i = 0; i < 100 && !output.includes('pikku: ready on'); i++)
              await new Promise((r) => setTimeout(r, 100))
            if (!output.includes(`ready on http://127.0.0.1:${ownPort}`))
              throw new Error(`wrong listen address:\n${output}`)
            if (!(await accepts('127.0.0.1')))
              throw new Error('the configured address refuses connections')
            // Another address of this machine, which only a wildcard bind
            // answers on.
            if (await accepts('127.0.0.2'))
              throw new Error('the binary also answers on 127.0.0.2')
          } finally {
            proc.kill('SIGTERM')
            await exited
          }
        }
      )

      await check(
        "runtime: HOST wins over the app's configured hostname",
        async () => {
          const result = await runToExit({}, { stopWithSigterm: true })
          if (!result.output.includes('ready on http://0.0.0.0:'))
            throw new Error(`wrong listen address:\n${result.output}`)
        }
      )

      // --- runtime telemetry (PIKKU_OTLP_*), against a real OTLP receiver ---
      const receive = async () => {
        const requests: Array<{
          url: string
          headers: Record<string, string | string[] | undefined>
          body: Buffer
        }> = []
        const server = createHttpServer((req, res) => {
          const chunks: Buffer[] = []
          req.on('data', (c) => chunks.push(c))
          req.on('end', () => {
            requests.push({
              url: req.url ?? '',
              headers: req.headers,
              body: Buffer.concat(chunks),
            })
            res.statusCode = 200
            res.end()
          })
        })
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
        const address = server.address() as { port: number }
        return {
          requests,
          endpoint: `http://127.0.0.1:${address.port}/v1/otlp`,
          close: () => new Promise<void>((r) => server.close(() => r())),
        }
      }

      /** Starts the binary on its own port, calls GET /todos, stops it with SIGTERM. */
      const serveOnce = async (env: Record<string, string>) => {
        const ownPort = await getFreePort()
        const proc = spawn(binaryPath, [], {
          env: {
            ...process.env,
            PORT: String(ownPort),
            HOST: '127.0.0.1',
            PIKKU_HOOK_LOG: HOOK_LOG,
            ...env,
          },
          stdio: 'pipe',
          cwd: join(DEPLOY_DIR, unitName),
        })
        const exited = new Promise<number | null>((r) => proc.on('exit', r))
        let ready = false
        for (let i = 0; i < 100 && !ready && proc.exitCode === null; i++) {
          try {
            await fetch(`http://127.0.0.1:${ownPort}/todos`)
            ready = true
          } catch {
            await new Promise((r) => setTimeout(r, 100))
          }
        }
        if (!ready) throw new Error('the binary never started listening')
        await fetch(`http://127.0.0.1:${ownPort}/todos`)
        proc.kill('SIGTERM')
        await exited
      }

      await check(
        'runtime: PIKKU_OTLP_ENDPOINT exports a function span, a log and process metrics; per-signal headers reach only their signal',
        async () => {
          const receiver = await receive()
          try {
            await serveOnce({
              PIKKU_OTLP_ENDPOINT: receiver.endpoint,
              PIKKU_OTLP_HEADERS: 'x-test-all=1',
              PIKKU_OTLP_TRACES_HEADERS: 'x-test-traces=1',
              PIKKU_PROJECT: 'verifier',
              PIKKU_STAGE: 'production',
            })
            const at = (suffix: string) =>
              receiver.requests.filter((r) => r.url.endsWith(suffix))
            const traces = at('/v1/traces')
            const logs = at('/v1/logs')
            const metrics = at('/v1/metrics')
            if (!traces.length) throw new Error('no trace export arrived')
            if (!logs.length) throw new Error('no log export arrived')
            if (!metrics.length) throw new Error('no metric export arrived')
            const decoded = traces.flatMap((r) => decodeTraces(r.body))
            const spans = decoded.flatMap((d) => d.items)
            if (!spans.some((s) => s.name === 'listTodos'))
              throw new Error(
                `no listTodos span in ${JSON.stringify(spans.map((s) => s.name))}`
              )
            const resource = decoded[0]!.resource
            if (
              JSON.stringify(resource['pikku.project']) !==
              '{"string":"verifier"}'
            )
              throw new Error(`resource ${JSON.stringify(resource)}`)
            for (const r of [...traces, ...logs, ...metrics]) {
              if (r.headers['x-test-all'] !== '1')
                throw new Error(`${r.url} lost x-test-all`)
            }
            if (!traces.every((r) => r.headers['x-test-traces'] === '1'))
              throw new Error('traces lost their own header')
            if ([...logs, ...metrics].some((r) => 'x-test-traces' in r.headers))
              throw new Error('the traces-only header leaked to logs/metrics')
          } finally {
            await receiver.close()
          }
        }
      )

      await check(
        'runtime: an unset endpoint, or PIKKU_TELEMETRY=0, opens no connection to the endpoint',
        async () => {
          const receiver = await receive()
          try {
            await serveOnce({})
            await serveOnce({
              PIKKU_TELEMETRY: '0',
              PIKKU_OTLP_ENDPOINT: receiver.endpoint,
            })
            if (receiver.requests.length)
              throw new Error(
                `${receiver.requests.length} request(s) reached the receiver`
              )
          } finally {
            await receiver.close()
          }
        }
      )

      for (const [label, env, message] of [
        [
          'a non-loopback http endpoint',
          { PIKKU_OTLP_ENDPOINT: 'http://telemetry.example.com:4318/v1/otlp' },
          /not a loopback address/,
        ],
        [
          'a remote http endpoint even with PIKKU_OTLP_ALLOW_REMOTE=1',
          {
            PIKKU_OTLP_ENDPOINT: 'http://telemetry.example.com:4318/v1/otlp',
            PIKKU_OTLP_ALLOW_REMOTE: '1',
          },
          /must be https/,
        ],
        [
          'credentials in the endpoint URL',
          { PIKKU_OTLP_ENDPOINT: 'http://user:pw@127.0.0.1:4318/v1/otlp' },
          /must not contain credentials/,
        ],
      ] as const) {
        await check(`runtime: ${label} is refused at boot`, async () => {
          const result = await runToExit({ ...env })
          if (result.code === 0 || result.code === null)
            throw new Error(`expected a non-zero exit, got ${result.code}`)
          if (!message.test(result.output))
            throw new Error(`wrong refusal:\n${result.output}`)
        })
      }
    } catch (e) {
      failures++
      results.push({
        name: 'runtime: binary start',
        passed: false,
        error: (e as Error).message,
      })
    } finally {
      await stopBinary()
    }
  }
}

// --- Results ---
console.log('='.repeat(60))
console.log('Standalone Deploy Verifier Results (bun runtime)')
console.log('='.repeat(60))
for (const r of results) {
  console.log(`  ${r.passed ? '✓' : '✗'} ${r.name}`)
  if (!r.passed && r.error) console.log(`    ${r.error}`)
}
console.log(`\n${results.length} tests, ${failures} failed`)
if (failures > 0) process.exit(1)
