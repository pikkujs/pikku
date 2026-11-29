/**
 * Verifier for host platform services in a standalone build: the app in
 * scenarios/host has no NATS code, and the host names the modules with
 * `pikku deploy plan --platformServices <module>` (repeatable).
 *
 * - `@pikku/queue-nats/platform-services`: with NATS_URL the bundle runs its
 *   queue and crons on the stage's stream, and its workers start only once
 *   the singletons exist (a job already waiting on the stream runs). Stopping
 *   drains the job in flight while the app's own services are still up.
 *   Without NATS_URL the same bundle runs on the in-memory queue.
 * - Two stacked modules (hosts/, outside the project, as a host's are) run in the order given, the second sees what the
 *   first returned, a key both return is the second's with a warning, and
 *   their lifecycles run around the app's (start in order, stop in reverse).
 * - A provider that does not take the flag refuses the build.
 *
 * The run-side NATS checks need nats-server 2.14+ (NATS_SERVER_BIN or PATH)
 * and bun; without them they are skipped and the rest still runs.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from '@nats-io/transport-node'
import { jetstream, jetstreamManager } from '@nats-io/jetstream'
import {
  freePort,
  prefixOf,
  startBroker,
  streamConfig,
  streamOf,
  until,
  type Stage,
} from './broker.js'

const SCENARIO = join(process.cwd(), 'scenarios', 'host')
const PIKKU_BIN = join(
  process.cwd(),
  '..',
  '..',
  'packages',
  'cli',
  'dist',
  'bin',
  'pikku.js'
)
const UNIT_DIR = join(
  SCENARIO,
  '.deploy',
  'standalone',
  'verifiers-deploy-standalone-nats-host'
)
const NATS_MODULE = '@pikku/queue-nats/platform-services'

const tryRun = (cmd: string, args: string[]): string | undefined => {
  try {
    return execFileSync(cmd, args, { stdio: 'pipe' }).toString()
  } catch {
    return undefined
  }
}
const NATS_BIN = process.env.NATS_SERVER_BIN ?? 'nats-server'
const natsVersion = tryRun(NATS_BIN, ['--version'])?.match(
  /v(\d+)\.(\d+)\.(\d+)/
)
const natsOk =
  !!natsVersion &&
  (Number(natsVersion[1]) > 2 ||
    (Number(natsVersion[1]) === 2 && Number(natsVersion[2]) >= 14))
const bunOk = tryRun('bun', ['--version']) !== undefined

let failures = 0
const check = async (name: string, fn: () => void | Promise<void>) => {
  try {
    await fn()
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures++
    console.log(`  ✗ ${name}\n      ${(error as Error).message}`)
  }
}

type Result = { code: number; output: string }
const pikku = (...args: string[]): Result => {
  try {
    const output = execFileSync('node', [PIKKU_BIN, ...args], {
      cwd: SCENARIO,
      stdio: 'pipe',
      timeout: 300_000,
    })
    return { code: 0, output: output.toString() }
  } catch (error) {
    const e = error as { status?: number; stdout?: Buffer; stderr?: Buffer }
    return {
      code: e.status ?? 1,
      output: `${e.stdout?.toString() ?? ''}${e.stderr?.toString() ?? ''}`,
    }
  }
}
const plan = (...modules: string[]): Result => {
  rmSync(join(SCENARIO, '.deploy'), { recursive: true, force: true })
  return pikku(
    'deploy',
    'plan',
    '--provider',
    'standalone',
    ...modules.flatMap((m) => ['--platformServices', m])
  )
}
const bundle = () => readFileSync(join(UNIT_DIR, 'bundle.js'), 'utf-8')
const generated = () =>
  readFileSync(join(UNIT_DIR, 'platform-services.gen.ts'), 'utf-8')

const procs: ChildProcess[] = []
type App = ReturnType<typeof run>
const run = (env: Record<string, string>) => {
  // Only what `env` sets: an inherited NATS_URL would turn the in-memory run
  // into a NATS one.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !/^(NATS_|PIKKU_PROJECT$|PIKKU_STAGE$)/.test(k)
    )
  )
  const proc = spawn('bun', [join(UNIT_DIR, 'bundle.js')], {
    cwd: UNIT_DIR,
    env: { ...inherited, HOST: '127.0.0.1', ...env },
    stdio: 'pipe',
  })
  procs.push(proc)
  let output = ''
  proc.stdout?.on('data', (d) => (output += d))
  proc.stderr?.on('data', (d) => (output += d))
  const exited = new Promise<number | null>((resolve) =>
    proc.on('close', resolve)
  )
  return { proc, exited, output: () => output }
}
process.on('exit', () => {
  for (const proc of procs) proc.kill('SIGKILL')
})
const ready = (app: App) =>
  until(
    'the app to be ready',
    () => /pikku: ready/.test(app.output()),
    30_000
  ).catch((e) => {
    throw new Error(`${e.message}\n${app.output().slice(-1500)}`)
  })
const enqueue = (port: number, id: string) =>
  fetch(`http://127.0.0.1:${port}/enqueue`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
const describeServices = async (port: number) =>
  (await (await fetch(`http://127.0.0.1:${port}/services`)).json()) as Record<
    string,
    string | undefined
  >
const markers = (app: App) =>
  app
    .output()
    .split('\n')
    .map((line) => line.match(/HOST_VERIFIER ([a-z]+:[A-Za-z]+)/)?.[1])
    .filter((m): m is string => !!m)
const stopAndWait = async (app: App) => {
  app.proc.kill('SIGTERM')
  const timer = setTimeout(() => app.proc.kill('SIGKILL'), 30_000)
  const code = await app.exited
  clearTimeout(timer)
  return code
}

console.log('Setting up: pikku all in scenarios/host...')
rmSync(join(SCENARIO, '.pikku'), { recursive: true, force: true })
const all = pikku('all')
if (all.code !== 0) {
  console.log(all.output)
  process.exit(1)
}

console.log(`\nBuild: deploy plan --platformServices ${NATS_MODULE}`)
const natsBuild = plan(NATS_MODULE)
await check('the build succeeds', () => {
  if (natsBuild.code !== 0) throw new Error(natsBuild.output.slice(-1500))
})
await check(
  'the entry imports a generated platform services file naming the module',
  () => {
    if (!existsSync(join(UNIT_DIR, 'platform-services.gen.ts')))
      throw new Error(
        `no platform-services.gen.ts: the flag was ignored\n${natsBuild.output.slice(-800)}`
      )
    if (!/queue-nats[\\/].*platform-services/.test(generated()))
      throw new Error(generated())
  }
)
await check('the bundle carries one copy of @pikku/core', () => {
  const copies = bundle().match(/class QueueJobDiscardedError\d*\b/g) ?? []
  if (copies.length !== 1)
    throw new Error(`${copies.length} copies of QueueJobDiscardedError`)
})

if (!bunOk) {
  console.log('\nSkipping run checks: bun not on PATH.')
} else {
  if (!natsOk) {
    console.log(
      '\nSkipping NATS run checks: no nats-server >= 2.14 (set NATS_SERVER_BIN).'
    )
  } else {
    const stage: Stage = {
      project: 'acme',
      stage: 'host',
      user: 'acme-host',
      password: 'pw-h',
    }
    const admin = { user: 'admin', password: 'admin-pw' }
    const broker = await startBroker(NATS_BIN, admin, [stage])
    process.on('exit', () => broker.stop())
    const adminNc = await connect({
      servers: broker.url,
      user: admin.user,
      pass: admin.password,
    })
    try {
      const adminJsm = await jetstreamManager(adminNc)
      // The host creates the stream; the module only attaches to it.
      await adminJsm.streams.add(streamConfig(stage))
      // Waiting before the app starts: it can only run once workers are
      // registered, and only succeeds if the singletons exist by then.
      await jetstream(adminNc).publish(
        `${prefixOf(stage)}.jobs`,
        JSON.stringify({ id: 'early' })
      )

      console.log('\nRun: with NATS_URL, the host module provides NATS')
      const port = await freePort()
      const app = run({
        PORT: String(port),
        NATS_URL: broker.url,
        NATS_USER: stage.user,
        NATS_PASSWORD: stage.password,
        PIKKU_PROJECT: stage.project,
        PIKKU_STAGE: stage.stage,
      })
      await check('the app sees the NATS queue and scheduler', async () => {
        await ready(app)
        const seen = await describeServices(port)
        if (
          !(seen.queue ?? '').endsWith('NatsQueueService') ||
          !(seen.scheduler ?? '').endsWith('NatsSchedulerService')
        )
          throw new Error(JSON.stringify(seen))
      })
      await check(
        'a job waiting on the stream before start runs once the workers start',
        () =>
          until('the early job', () =>
            app.output().includes('job done early')
          ).catch((e) => {
            throw new Error(`${e.message}\n${app.output().slice(-1500)}`)
          })
      )
      await check('a job enqueued over HTTP goes through NATS', async () => {
        await enqueue(port, 'n1')
        await until('job n1', () =>
          app.output().includes('job started n1 queue=bound NatsQueueService')
        )
        await until('job n1 done', () => app.output().includes('job done n1'))
      })
      await check('the cron is scheduled on the stage stream', async () => {
        const info = await adminJsm.streams.info(streamOf(stage), {
          subjects_filter: `${prefixOf(stage)}._schedule.>`,
        })
        if (Object.keys(info.state.subjects ?? {}).length !== 1)
          throw new Error(JSON.stringify(info.state.subjects))
      })
      await check(
        "stopping drains the job in flight while the app's services are up",
        async () => {
          await enqueue(port, 'slow')
          await until('the slow job to start', () =>
            app.output().includes('job started slow')
          )
          const code = await stopAndWait(app)
          if (!app.output().includes('job done slow'))
            throw new Error(
              `the in-flight job was cut off:\n${app.output().split('\n').slice(-25).join('\n')}`
            )
          if (code !== 0) throw new Error(`exited ${code}`)
        }
      )
    } finally {
      await adminNc.close().catch(() => {})
      broker.stop()
    }
  }

  console.log('\nRun: the same bundle without NATS_URL')
  {
    const port = await freePort()
    const app = run({ PORT: String(port) })
    await check('it runs on the in-memory queue', async () => {
      await ready(app)
      const seen = await describeServices(port)
      if (!(seen.queue ?? '').endsWith('InMemoryQueueService'))
        throw new Error(JSON.stringify(seen))
      await enqueue(port, 'm1')
      await until('job m1', () => app.output().includes('job done m1'))
    })
    await stopAndWait(app)
  }

  console.log('\nBuild and run: two stacked host modules')
  const stacked = plan('../../hosts/first.ts', '../../hosts/second.ts')
  await check('the build succeeds', () => {
    if (stacked.code !== 0) throw new Error(stacked.output.slice(-1500))
  })
  if (stacked.code === 0) {
    const port = await freePort()
    const app = run({ PORT: String(port) })
    await check(
      'the second module sees what the first returned and wins a shared key',
      async () => {
        await ready(app)
        const seen = await describeServices(port)
        if (
          seen.hostTag !== 'first' ||
          seen.sawFirst !== 'first' ||
          seen.shared !== 'from-second'
        )
          throw new Error(JSON.stringify(seen))
      }
    )
    await check('the collision is warned about, naming both modules', () => {
      const warning = app
        .output()
        .split('\n')
        .find((line) => /shared/.test(line) && /second/.test(line))
      if (!warning || !/first/.test(warning))
        throw new Error(app.output().slice(-1500))
    })
    await stopAndWait(app)
    await check(
      "the host lifecycles run around the app's: start in order, stop in reverse",
      () => {
        const expected = [
          'first:beforeStart',
          'second:beforeStart',
          'app:beforeStart',
          'first:afterStart',
          'second:afterStart',
          'app:afterStart',
          'app:beforeStop',
          'second:beforeStop',
          'first:beforeStop',
          'app:afterStop',
          'second:afterStop',
          'first:afterStop',
        ]
        const seen = markers(app).filter((m) => !/appResource/.test(m))
        if (seen.join() !== expected.join())
          throw new Error(`got ${seen.join(', ')}`)
      }
    )
  }
}

console.log('\nBuild: a provider that does not take the flag')
await check('refuses the build, naming the flag and the provider', () => {
  rmSync(join(SCENARIO, '.deploy'), { recursive: true, force: true })
  const refused = pikku(
    'deploy',
    'plan',
    '--config',
    join(SCENARIO, 'pikku.plain-provider.config.json'),
    '--platformServices',
    NATS_MODULE
  )
  if (refused.code === 0)
    throw new Error(`the build succeeded:\n${refused.output.slice(-800)}`)
  if (!/--platformServices/.test(refused.output))
    throw new Error(refused.output.slice(-1500))
})

for (const proc of procs) proc.kill('SIGKILL')
if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll checks passed')
