/**
 * Verifier: `pikku scenario run` runs a scenario's setup and check steps
 * (`given`/`then` with a pikkuScenarioStep) in its own process, with no virtual
 * user, while the app call between them goes out as one.
 *
 * 1. A run with local steps on either side of a virtual user call passes.
 * 2. A scenario whose compiled graph is from an older inspector, with its steps
 *    as plain RPC nodes, is held back with a reason that names the stale graph,
 *    not failed with the guard's "internal step" refusal.
 */

import { spawn, spawnSync } from 'child_process'
import { readFileSync, writeFileSync } from 'fs'
import { connect } from 'net'
import { join } from 'path'

const PROJECT_DIR = process.cwd()
const REPO_ROOT = join(PROJECT_DIR, '..', '..')
const PIKKU_BIN = join(REPO_ROOT, 'packages', 'cli', 'dist', 'bin', 'pikku.js')
const PORT = 4021
const META = join(
  PROJECT_DIR,
  '.pikku',
  'scenarios',
  'meta',
  'onlyLocalStepsScenario.gen.json'
)

let failures = 0
const record = (name: string, error?: string) => {
  if (error) failures++
  console.log(`${error ? '✗' : '✓'} ${name}${error ? `\n    ${error}` : ''}`)
}

const pikku = (args: string[]) => {
  const result = spawnSync(process.execPath, [PIKKU_BIN, ...args], {
    cwd: PROJECT_DIR,
    encoding: 'utf-8',
    timeout: 240_000,
    maxBuffer: 64 * 1024 * 1024,
  })
  return { code: result.status, output: `${result.stderr}${result.stdout}` }
}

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

const waitFor = async (
  condition: () => Promise<boolean>,
  timeoutMs: number
) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await condition()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

// 1. given and then run here, ada's call runs over HTTP, and both pass.
{
  const run = pikku([
    'scenario',
    'run',
    'local',
    '--spawn',
    '--tags',
    'local-steps',
  ])
  record(
    'given/then steps run locally around a virtual user call',
    run.code === 0 && /2\/2 scenarios passed/.test(run.output)
      ? undefined
      : `exit ${run.code}:\n${run.output.slice(-1500)}`
  )
}

// 2. The graph an older inspector wrote: each scenario step a plain RPC node.
// Run against a server started here, because --spawn would regenerate it.
{
  const fresh = readFileSync(META, 'utf-8')
  const server = spawn(
    process.execPath,
    [PIKKU_BIN, 'dev', '--port', String(PORT)],
    {
      cwd: PROJECT_DIR,
      stdio: 'ignore',
    }
  )
  try {
    if (!(await waitFor(listening, 180_000))) {
      throw new Error(`pikku dev never listened on ${PORT}`)
    }
    const meta = JSON.parse(fresh)
    delete meta.wireMethods
    meta.nodes['a pair'] = {
      nodeId: 'a pair',
      rpcName: 'hasTwoNumbers',
      scenarioStepPhase: 'given',
      input: { label: 'pair' },
      outputVar: 'pair',
      next: 'the pair sums to ten',
    }
    meta.nodes['the pair sums to ten'] = {
      nodeId: 'the pair sums to ten',
      rpcName: 'seesTheSum',
      scenarioStepPhase: 'then',
      input: { sum: 10, expected: 10 },
      next: 'step_2',
    }
    writeFileSync(META, JSON.stringify(meta, null, 2))

    const run = pikku([
      'scenario',
      'run',
      'local',
      '--flows',
      'onlyLocalStepsScenario',
    ])
    record(
      'a scenario graph from an older inspector is held back as stale, not refused as an internal step',
      run.code !== 0 &&
        /compiled graph is from an older inspector/.test(run.output) &&
        !/as an internal step/.test(run.output)
        ? undefined
        : `exit ${run.code}:\n${run.output.slice(-1500)}`
    )
  } catch (error) {
    record('stale scenario graph', (error as Error).message)
  } finally {
    writeFileSync(META, fresh)
    server.kill('SIGKILL')
  }
}

process.exit(failures > 0 ? 1 : 0)
