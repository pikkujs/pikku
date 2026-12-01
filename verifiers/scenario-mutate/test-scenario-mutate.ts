/**
 * Verifier: `pikku scenario mutate` never leaves a project worse than it found it.
 *
 * The command rewrites the user's own source once per mutant, so the promises
 * that matter are about the source and the processes, not only the score:
 *
 * 1. A `--files` glob that matches nothing fails.
 * 2. A scenario that cannot run on clean code cannot judge mutants.
 * 3. SIGINT and SIGHUP while a mutant is spliced in put the original back and
 *    leave no server running.
 * 4. After SIGKILL, which nothing can handle, the next run puts the original back.
 * 5. A file edited during a run is never overwritten.
 * 6. A mutant that loops forever leaves no server behind.
 * 7. The whole chain: a kill, a survivor, the gate, the source intact.
 *
 * The signal cases wait to see the file change before acting, so none of them
 * can pass by being early.
 */

import { spawn, spawnSync, type ChildProcess } from 'child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { connect } from 'net'
import { join } from 'path'
import { execCli } from '../exec-cli.js'

const PROJECT_DIR = process.cwd()
const REPO_ROOT = join(PROJECT_DIR, '..', '..')
const PIKKU_BIN = join(REPO_ROOT, 'packages', 'cli', 'dist', 'bin', 'pikku.js')
const TARGET = 'src/functions/arithmetic.functions.ts'
const TARGET_PATH = join(PROJECT_DIR, TARGET)
const RECOVERY_PATH = join(PROJECT_DIR, '.pikku-mutate-recovery.json')
const PORT = 4021

let failures = 0
const record = (name: string, error?: string) => {
  if (error) failures++
  console.log(`${error ? '✗' : '✓'} ${name}${error ? `\n    ${error}` : ''}`)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const source = () => readFileSync(TARGET_PATH, 'utf-8')
const PRISTINE = source()

const listening = () =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ port: PORT, host: '127.0.0.1' })
    const settle = (value: boolean) => {
      socket.destroy()
      resolve(value)
    }
    socket.once('connect', () => settle(true))
    socket.once('error', () => settle(false))
  })

const killLeftoverServers = () => {
  const server = new RegExp(`pikku(\\.js)? dev --port ${PORT}\\b`)
  const { stdout } = spawnSync('ps', ['-A', '-o', 'pid=,args='], {
    encoding: 'utf-8',
  })
  for (const line of stdout.split('\n')) {
    const pid = Number.parseInt(line, 10)
    if (!pid || !server.test(line)) continue
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already gone
    }
  }
}

const waitFor = async (
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 240_000
) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await condition()) return true
    await sleep(25)
  }
  return false
}

const startMutate = (extra: string[]) => {
  const child: ChildProcess = spawn(
    process.execPath,
    [
      PIKKU_BIN,
      'scenario',
      'mutate',
      'local',
      '--files',
      TARGET,
      '--flows',
      'arithmeticScenario',
      ...extra,
    ],
    { cwd: PROJECT_DIR, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let output = ''
  child.stdout?.on('data', (d: Buffer) => (output += d))
  child.stderr?.on('data', (d: Buffer) => (output += d))
  const exited = new Promise<number | null>((resolve) =>
    child.once('exit', (code) => resolve(code))
  )
  return {
    child,
    exited,
    output: () => output.slice(-1500),
    said: (pattern: RegExp) => pattern.test(output),
  }
}

/** Run `body` against a clean target, and leave it clean whatever happens. */
const check = async (
  name: string,
  body: (original: string) => Promise<string | undefined>
) => {
  try {
    writeFileSync(TARGET_PATH, PRISTINE)
    record(name, await body(PRISTINE))
  } catch (error) {
    record(name, (error as Error).message.slice(-1500))
  } finally {
    killLeftoverServers()
    writeFileSync(TARGET_PATH, PRISTINE)
    rmSync(RECOVERY_PATH, { force: true })
    await sleep(500)
  }
}

// 1. A glob that matches nothing is an error, not an empty pass.
{
  const name = 'a --files glob that matches nothing fails the run'
  let message = 'exited zero'
  try {
    execCli(
      `${process.execPath} ${PIKKU_BIN} scenario mutate local --files src/does-not-exist.ts --flows arithmeticScenario`,
      { cwd: PROJECT_DIR, timeout: 240_000 }
    )
  } catch (error) {
    message = (error as Error).message
  }
  record(
    name,
    /No mutants were generated/.test(message)
      ? undefined
      : `expected a non-zero exit saying no mutants were generated, got: ${message.slice(0, 400)}`
  )
}

// 2. A scenario that does not run on clean code cannot judge mutants.
{
  const name = 'a scenario that cannot run on the unmutated code is refused'
  let message = 'exited zero'
  try {
    execCli(
      `${process.execPath} ${PIKKU_BIN} scenario mutate local --files ${TARGET} --flows noSuchScenario --max-mutants 1`,
      { cwd: PROJECT_DIR, timeout: 480_000 }
    )
  } catch (error) {
    message = (error as Error).message
  }
  record(
    name,
    /(fails|did not run) on the unmutated code/.test(message) &&
      /Unknown scenario\(s\): noSuchScenario/.test(message)
      ? undefined
      : `expected a refusal naming the unmutated code, got: ${message.slice(0, 400)}`
  )
}

// 3. A signal while a mutant is in the source and its server is up.
for (const signal of ['SIGINT', 'SIGHUP'] as const) {
  await check(
    `${signal} puts the original source back and leaves no server`,
    async (original) => {
      const run = startMutate(['--max-mutants', '3'])
      const ready = await waitFor(
        async () => source() !== original && (await listening())
      )
      if (!ready) {
        run.child.kill('SIGKILL')
        return `no mutant was ever served:\n${run.output()}`
      }
      run.child.kill(signal)
      await run.exited
      if (source() !== original) return 'the source still holds the mutant'
      if (!(await waitFor(async () => !(await listening()), 10_000)))
        return `a server is still listening on ${PORT}`
      if (existsSync(RECOVERY_PATH)) return 'the recovery file was left behind'
    }
  )
}

// 4. SIGKILL runs no handler, so the next run has to repair the source.
await check(
  'after SIGKILL the next run puts the original source back',
  async (original) => {
    const run = startMutate(['--max-mutants', '3'])
    if (!(await waitFor(() => source() !== original))) {
      run.child.kill('SIGKILL')
      return `the run never put a mutant into the source:\n${run.output()}`
    }
    run.child.kill('SIGKILL')
    await run.exited
    killLeftoverServers()
    // Let the orphaned codegen or tsc of the killed run finish.
    await sleep(20_000)
    killLeftoverServers()
    if (source() === original) return 'the kill landed after the restore'
    const next = startMutate(['--list'])
    const code = await next.exited
    if (code !== 0)
      return `the next run failed (exit ${code}):\n${next.output()}`
    if (source() !== original)
      return `the next run left the mutant in place (exit ${code}):\n${next.output()}`
    if (existsSync(RECOVERY_PATH)) return 'the recovery file was left behind'
  }
)

// 5. Somebody saves the file while a mutant is in it.
await check(
  'a file edited during a run is not overwritten',
  async (original) => {
    const run = startMutate(['--max-mutants', '3'])
    if (!(await waitFor(() => source() !== original))) {
      run.child.kill('SIGKILL')
      return `the run never put a mutant into the source:\n${run.output()}`
    }
    const edited = `${source()}\n// edited while mutating\n`
    writeFileSync(TARGET_PATH, edited)
    const code = await run.exited
    if (source() !== edited) return 'the edit was overwritten'
    if (code === 0) return 'the run exited zero'
    if (!existsSync(RECOVERY_PATH))
      return 'the original was not kept in the recovery file'
    if (!run.said(/changed while/))
      return `the run did not say why it stopped:\n${run.output()}`
  }
)

// 6. A mutant that never returns keeps its server's event loop busy.
await check(
  'a mutant that loops forever leaves no server behind',
  async (original) => {
    writeFileSync(
      TARGET_PATH,
      original.replace(
        'func: async (_services, { value }) => ({ half: value / 2 }),',
        `func: async (_services, { value }) => {
    let i = 0
    while (i < 1) i++
    return { half: (value / 2) * i }
  },`
      )
    )
    const looping = source()
    if (looping === original) return 'could not add the loop to the fixture'
    // Only UpdateOperator is left: `i++` becomes `i--`, which never ends.
    const run = startMutate([
      '--timeout',
      '1',
      '--exclude',
      'StringLiteral,ArrayDeclaration,ArithmeticOperator,ArrowFunction,ObjectLiteral,EqualityOperator,ConditionalExpression,BlockStatement,AssignmentOperator',
    ])
    await run.exited
    if (!run.said(/UpdateOperator → /))
      return `the looping mutant was not run:\n${run.output()}`
    if (!(await waitFor(async () => !(await listening()), 5_000)))
      return `a server is still listening on ${PORT}:\n${run.output()}`
    if (source() !== looping) return 'the source was not restored'
  }
)

// 7. The whole chain: a caught mutant, a survivor, the gate, the source intact.
{
  const name =
    'kills the mutant the scenario asserts on, reports the one it does not, fails the gate'
  const original = readFileSync(TARGET_PATH, 'utf-8')
  let output = ''
  let exited = 'exited zero'
  try {
    execCli(
      `${process.execPath} ${PIKKU_BIN} scenario mutate local --files ${TARGET} --flows arithmeticScenario --min-score 100`,
      { cwd: PROJECT_DIR, timeout: 480_000 }
    )
  } catch (error) {
    exited = 'non-zero'
    output = (error as Error).message
  }
  const problems = [
    exited === 'non-zero'
      ? ''
      : 'the --min-score 100 gate did not fail the run',
    /arithmetic\.functions\.ts:\d+ ArithmeticOperator → killed/.test(output)
      ? ''
      : 'no killed mutant reported',
    new RegExp(`${TARGET}:\\d+\\s+ArithmeticOperator → value \\* 2`).test(
      output
    )
      ? ''
      : 'the survivor (half → value * 2) is not listed by file, line and mutator',
    /Mutation score\s+50%/.test(output) ? '' : 'score is not 50%',
    readFileSync(TARGET_PATH, 'utf-8') === original
      ? ''
      : 'the source was not restored',
  ].filter(Boolean)
  record(
    name,
    problems.length
      ? `${problems.join('; ')}\n${output.slice(-600)}`
      : undefined
  )
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll checks passed')
