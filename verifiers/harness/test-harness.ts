import { test } from 'node:test'
import * as assert from 'node:assert'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createScenarioRunner } from '@pikku/test/scenario'
import { pikkuState } from '@pikku/core/state'
import { HARNESS_RUN, harnessRunExtension } from '@pikku/harness/engine'
import { verifierRunnableHarness } from './src/functions/build.harness.js'

const out = join(process.cwd(), '.pikku')
const read = (path: string) => readFile(join(out, path), 'utf8')

const filesUnder = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true, recursive: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))

test('harness declarations imported from @pikku/harness are read', async () => {
  const meta = JSON.parse(await read('harness/pikku-harness-meta.gen.json'))
  assert.deepEqual(meta.harnessesMeta.verifierExploration.gates, [])
  assert.deepEqual(meta.harnessesMeta.verifierExploration.assets, {
    accepts: ['image/*'],
    produces: ['image/png'],
  })
  assert.deepEqual(meta.harnessesMeta.verifierHarness.gates, [
    { name: 'verifierTypesGate' },
    { name: 'verifierReviewer', failOn: 'medium' },
  ])
  assert.equal(
    meta.gateAgentsMeta.verifierReviewer.goal,
    'The change adds no unused code'
  )
  assert.deepEqual(meta.harnessesMeta.verifierHarness.agent, {
    model: 'default',
    prompt: 'agent/prompt.md',
    mcp: { blender: { command: 'uvx', args: ['blender-mcp'] } },
    talk: { tools: 'read' },
  })
  assert.deepEqual(meta.harnessesMeta.verifierHarness.writes, ['src/**'])
  assert.equal(meta.gatesMeta.verifierTypesGate.harness, true)
  assert.deepEqual(meta.gatesMeta.verifierTypesGate.writes, [])
})

test('the gate names union holds every gate and gate agent', async () => {
  const names = await read('harness/pikku-harness-gate-names.gen.ts')
  assert.match(names, /"verifierReviewer" \| "verifierTypesGate"/)
})

test('nothing outside the harness output loads or lists a gate', async () => {
  // `pikku all` writes the harness output once at the top and once per backend.
  const all = await filesUnder(out)
  // surface-usage is a report of which Pikku exports each source file uses.
  const app = all.filter(
    (file) =>
      !relative(out, file).split(sep).includes('harness') &&
      !file.endsWith('surface-usage.gen.json')
  )
  const bootstraps = app.filter((file) => file.includes('bootstrap'))
  assert.ok(bootstraps.length > 0)
  for (const file of bootstraps)
    assert.doesNotMatch(await readFile(file, 'utf8'), /harness/i, file)
  // The app's own function is there, so an empty or missing output cannot pass.
  const mentions = async (word: string) => {
    const found: string[] = []
    for (const file of app)
      if ((await readFile(file, 'utf8')).includes(word))
        found.push(relative(out, file))
    return found
  }
  assert.notDeepEqual(await mentions('greet'), [])
  assert.deepEqual(await mentions('verifierTypesGate'), [])
  assert.deepEqual(await mentions('build.harness'), [])
})

test('core no longer ships a harness entry point', () => {
  const require = createRequire(import.meta.url)
  assert.throws(
    () => require.resolve('@pikku/core/harness'),
    /ERR_PACKAGE_PATH_NOT_EXPORTED|not defined by "exports"|Cannot find/
  )
})

test('the engine runs a declared harness as a workflow until its gates pass', async () => {
  const worktree = await mkdtemp(join(tmpdir(), 'pikku-harness-verifier-'))
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: worktree, encoding: 'utf8' })
  const commit = async (file: string) => {
    await writeFile(join(worktree, file), file)
    git('add', '-A')
    git('commit', '-q', '-m', file)
  }
  try {
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Verifier')
    git('config', 'user.email', 'verifier@example.invalid')
    git('config', 'commit.gpgsign', 'false')
    await commit('README.md')
    git('checkout', '-q', '-b', 'work')

    // The workflow is the compiled one: `pikku` read `pikkuHarnessWorkflowFunc`
    // into a graph of one call to `runHarness`, and the bootstrap registers it.
    await import('./.pikku/pikku-bootstrap.gen.js')
    const name = 'verifierHarnessRun'
    // The service hosts scenarios too: both extensions are on it, and neither
    // shadows the other.
    const { workflowService: service } = createScenarioRunner()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
      workflowService: service,
    } as never)
    const reviews: string[] = []
    let done = 0
    service.addRunExtension(
      harnessRunExtension(({ harness, input }) => {
        assert.equal(harness, 'verifierRunnableHarness')
        assert.deepEqual(input, {})
        return {
          worktree,
          base: 'main',
          harness: verifierRunnableHarness,
          services: {},
          agent: async ({ attempt }) => {
            await commit(`attempt-${attempt}`)
            return { outcome: 'done' }
          },
          gateAgent: async (reviewer, { attempt }) => {
            reviews.push(reviewer.name)
            return attempt === 1
              ? [{ severity: reviewer.failOn, message: 'dead code' }]
              : []
          },
          markDone: async () => {
            done++
          },
        }
      })
    )
    let runId = ''
    await service.startWorkflow(
      name,
      {},
      { type: HARNESS_RUN },
      undefined as never,
      { inline: true, onRunCreated: (id) => void (runId = id) }
    )
    const output = (await service.getRun(runId))!.output as {
      status: string
      attempts: number
    }
    assert.equal(output.status, 'done')
    assert.equal(output.attempts, 2)
    assert.deepEqual(reviews, ['verifierReviewer', 'verifierReviewer'])
    assert.equal(done, 1)
    // The scenario extension is still there for a scenario's wire.
    pikkuState(null, 'workflows', 'meta').scn = {
      name: 'scn',
      pikkuFuncId: 'scn',
      source: 'scenario',
    } as never
    const scenarioWire: any = service.createWorkflowWire(
      'scn',
      'run-x',
      {} as never
    )
    assert.equal(typeof scenarioWire.given, 'function')
    assert.equal(typeof scenarioWire.runHarness, 'undefined')
  } finally {
    await rm(worktree, { recursive: true, force: true })
  }
})

test('a harness workflow on a service with only the scenario extension fails clearly', async () => {
  await import('./.pikku/pikku-bootstrap.gen.js')
  const { workflowService } = createScenarioRunner()
  pikkuState(null, 'package', 'singletonServices', {
    logger: { error() {}, info() {}, warn() {}, debug() {} },
    workflowService,
  } as never)
  let runId = ''
  await assert.rejects(
    workflowService.startWorkflow(
      'verifierHarnessRun',
      {},
      { type: HARNESS_RUN },
      undefined as never,
      { inline: true, onRunCreated: (id) => void (runId = id) }
    ),
    /calls the wire method 'runHarness'.*which this run's wire does not have/
  )
  assert.equal((await workflowService.getRun(runId))?.status, 'failed')
})

test('a workflow declares its orchestrator queue config, and the meta carries it', async () => {
  const meta = JSON.parse(
    await read('queue/pikku-queue-workers-wirings-meta.gen.json')
  )
  assert.deepEqual(meta['wf-orchestrator-verifier-capture'].config, {
    batchSize: 2,
  })
  assert.equal(meta['wf-orchestrator-verifier-harness-run'].config, undefined)
})

test('a harness workflow runs as a step of another workflow', async () => {
  const worktree = await mkdtemp(join(tmpdir(), 'pikku-harness-child-'))
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: worktree, encoding: 'utf8' })
  try {
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Verifier')
    git('config', 'user.email', 'verifier@example.invalid')
    git('config', 'commit.gpgsign', 'false')
    await writeFile(join(worktree, 'README.md'), 'readme')
    git('add', '-A')
    git('commit', '-q', '-m', 'init')
    git('checkout', '-q', '-b', 'work')

    await import('./.pikku/pikku-bootstrap.gen.js')
    const { workflowService: service } = createScenarioRunner()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
      workflowService: service,
    } as never)
    service.addRunExtension(
      harnessRunExtension(() => ({
        worktree,
        base: 'main',
        harness: { name: 'child', gates: [] },
        services: {},
        agent: async () => ({ outcome: 'done' }),
        markDone: async () => {},
      }))
    )
    let runId = ''
    await service.startWorkflow(
      'verifierCapture',
      { site: 'example.test' },
      { type: 'http' },
      undefined as never,
      { inline: true, onRunCreated: (id) => void (runId = id) }
    )
    const run = (await service.getRun(runId))!
    assert.equal(run.status, 'completed', JSON.stringify(run.error))
    assert.equal((run.output as { status: string }).status, 'done')
  } finally {
    await rm(worktree, { recursive: true, force: true })
  }
})
