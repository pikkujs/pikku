import { Database } from 'bun:sqlite'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdtempSync,
  cpSync,
  readdirSync,
  symlinkSync,
  mkdirSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, basename } from 'node:path'
import assert from 'node:assert/strict'
import { verifyPublicApi } from './public-api.mjs'
import { collect } from './collector.mjs'
import { client, until } from './client.mjs'
import { exercise } from './surface.mjs'

const project = resolve(process.argv[2] || process.env.PIKKU_PROBE_APP || '.')
assert(
  existsSync(
    join(project, 'packages/functions/test/features/telemetry.feature.ts')
  ),
  'Pass the path to the installed Studio Probe app'
)
const dir = mkdtempSync(join(tmpdir(), 'pikku-probe-'))
const sink = await collect()
const token = randomBytes(32).toString('hex')
const operator = randomBytes(32).toString('hex')
const hookSecret = randomBytes(32).toString('base64')
const env = {
  PROBE_HOOK_SECRET: hookSecret,
  PROBE_DIRECTORY_URL: sink.url,
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: tmpdir(),
  ...(process.env.PIKKU_INSPECTOR && {
    PIKKU_INSPECTOR: process.env.PIKKU_INSPECTOR,
  }),
  ...(process.env.PIKKU_INSPECTOR_RS_BIN && {
    PIKKU_INSPECTOR_RS_BIN: resolve(process.env.PIKKU_INSPECTOR_RS_BIN),
  }),
  ...(process.env.PIKKU_INSPECTOR_GO_BIN && {
    PIKKU_INSPECTOR_GO_BIN: resolve(process.env.PIKKU_INSPECTOR_GO_BIN),
  }),
  PIKKU_STUDIO_TOKEN: token,
  PROBE_OPERATOR: operator,
  PROBE_SESSION_KEY: randomBytes(32).toString('hex'),
  PROBE_URL: 'http://127.0.0.1',
  OPENAI_BASE_URL: sink.url + '/v1',
  OPENAI_API_KEY: 'local-test-only',
  VIRTUAL_USER_MODEL: 'openai/probe',
  CORS_ORIGINS: 'http://127.0.0.1:7104',
}
function run(args, server = false) {
  const child = spawn(
    'bun',
    [
      '--preload',
      join(import.meta.dirname, 'preload.mjs'),
      join(dir, 'node_modules/@pikku/cli/dist/bin/pikku.js'),
      ...args,
    ],
    {
      cwd: dir,
      env: server ? { ...env, PIKKU_OTLP_ENDPOINT: sink.url } : env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: server ? 240000 : 120000,
    }
  )
  let log = ''
  const record = (chunk) => {
    log = (log + chunk.toString()).slice(-32000)
    if (process.env.PROBE_VERBOSE) process.stdout.write(chunk)
  }
  child.stdout.on('data', record)
  child.stderr.on('data', record)
  const closed = once(child, 'close')
  return {
    child,
    closed,
    log: () => log,
    async done() {
      const [exit] = await closed
      if (exit !== 0)
        throw new Error(args.join(' ') + ' failed\n' + log.slice(-2200))
      return log
    },
  }
}
let server, db, api
try {
  // Never open the project's own dev database, credentials, signing key or env files.
  for (const name of [
    'packages',
    'apps',
    'db',
    'package.json',
    'tsconfig.json',
    'pikku.config.json',
    'bunfig.toml',
  ]) {
    cpSync(join(project, name), join(dir, name), {
      recursive: true,
      filter: (p) =>
        ![
          'node_modules',
          '.tmp',
          '.pikku',
          '.pikku-runtime',
          '.git',
          'dist',
          '.cache',
        ].includes(basename(p)) && !basename(p).startsWith('.env'),
    })
  }
  const modules = join(dir, 'node_modules')
  mkdirSync(join(modules, '@project'), { recursive: true })
  for (const name of readdirSync(join(project, 'node_modules'))) {
    if (name !== '@project')
      symlinkSync(
        join(project, 'node_modules', name),
        join(modules, name),
        'dir'
      )
  }
  for (const group of ['packages', 'apps'])
    for (const name of readdirSync(join(dir, group))) {
      const pkg = join(dir, group, name)
      if (!existsSync(join(pkg, 'package.json'))) continue
      const id = JSON.parse(readFileSync(join(pkg, 'package.json'))).name
      if (id.startsWith('@project/')) symlinkSync(pkg, join(modules, id), 'dir')
      const deps = join(project, group, name, 'node_modules')
      if (existsSync(deps)) symlinkSync(deps, join(pkg, 'node_modules'), 'dir')
    }
  for (const file of ['host.mjs', 'errors.mjs'])
    cpSync(join(import.meta.dirname, file), join(dir, file))
  console.log('Preparing disposable Probe database')
  await run(['all']).done()
  await run(['db', 'migrate']).done()
  db = new Database(join(dir, '.pikku-runtime/dev.db'))
  db.exec('PRAGMA journal_mode=WAL')
  db.exec(readFileSync(join(dir, 'db/sqlite-dev-seed.sql'), 'utf8'))
  db.close()
  db = null
  // The analytics origin allowlist is configured at startup. Choose a
  // loopback port before booting so a browser can run on that same origin.
  let port = '0'
  if (process.env.PROBE_BROWSER === '1') {
    const reservation = createServer().listen(0, '127.0.0.1')
    await once(reservation, 'listening')
    port = String(reservation.address().port)
    env.CORS_ORIGINS += ',http://127.0.0.1:' + port
    await new Promise((resolve) => reservation.close(resolve))
  }
  server = run(
    [
      'dev',
      '--platform-services',
      './host.mjs',
      '--no-frontends',
      '--no-watch',
      '--test',
      '--port',
      port,
    ],
    true
  )
  const base = await until(
    'isolated dev server',
    async () => {
      if (server.child.exitCode !== null)
        throw new Error('Backend failed to start')
      const file = join(dir, '.pikku-runtime/dev-address.json')
      if (!existsSync(file)) return
      const address = new URL(JSON.parse(readFileSync(file)).apiUrl)
      address.hostname = '127.0.0.1'
      return address.origin
    },
    90000
  )
  db = new Database(join(dir, '.pikku-runtime/dev.db'), { readonly: true })
  assert.match(
    server.log(),
    /Probe marker cli-echo/,
    'Missing CLI renderer output'
  )
  api = await client(base, token, operator)
  api.hookSecret = hookSecret
  const { JoseJWTService } = await import(
    join(dir, 'node_modules/@pikku/jose/dist/index.js')
  )
  api.jwt = new JoseJWTService(async () => [
    { id: 'probe', value: env.PROBE_SESSION_KEY },
  ])
  await exercise(api, sink, db, dir, async () => {
    const log = await run([
      'scenario',
      'run',
      'ci',
      '--api-url',
      base,
      '--features',
      'telemetryFeature',
    ]).done()
    assert.match(log, /\b([1-9]\d*)\/\1 scenarios passed/)
    console.log(
      log
        .split('\n')
        .filter((line) => line.startsWith('PASS '))
        .join('\n')
    )
  })
  verifyPublicApi(dir, process.env.PROBE_BROWSER === '1')
  // Optional replay for downstream visualisers. Only the disposable server's
  // public run feed is recorded, never request bodies, tokens or headers.
  if (process.env.PIKKU_PROBE_CAPTURE) {
    const { baseline, events } = api
    // Freeze the model inputs with the stream so a later code generation
    // pass in the linked project cannot change what the replay verifies.
    const root = join(dir, 'packages/functions/.pikku')
    const files = Object.fromEntries(
      readdirSync(root, { recursive: true })
        .filter(
          (f) =>
            f === 'function/pikku-functions-meta-verbose.gen.json' ||
            /^[^/]+\/[^/]*-meta\.gen\.json$|^workflow\/meta\/[^/]+\.gen\.json$/.test(
              f
            )
        )
        .map((f) => [f, JSON.parse(readFileSync(join(root, f), 'utf8'))])
    )
    writeFileSync(
      process.env.PIKKU_PROBE_CAPTURE,
      JSON.stringify({ baseline, events, files }),
      { mode: 0o600, flag: 'wx' }
    )
  }
} catch (error) {
  if (server) console.error(server.log().slice(-1350))
  throw error
} finally {
  const closing = api?.close()
  if (server) {
    server.child.kill('SIGTERM')
    const kill = setTimeout(() => server.child.kill('SIGKILL'), 5000)
    await server.closed
    clearTimeout(kill)
  }
  db?.close()
  sink.close()
  rmSync(dir, { recursive: true, force: true })
  await closing
}
