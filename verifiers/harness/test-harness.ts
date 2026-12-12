import { test } from 'node:test'
import * as assert from 'node:assert'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { pikkuState } from '@pikku/core/state'
import { addWorkflow } from '@pikku/core/workflow'
import { HARNESS_RUN, runHarness } from '@pikku/harness/engine'
import { verifierRunnableHarness } from './src/functions/build.harness.js'

const out = join(process.cwd(), '.pikku')
const read = (path: string) => readFile(join(out, path), 'utf8')

const filesUnder = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true, recursive: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))

test('harness declarations imported from @pikku/harness are read', async () => {
  const meta = JSON.parse(await read('harness/pikku-harness-meta.gen.json'))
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

    const name = 'verifierHarnessRun'
    const service = new InMemoryWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
      workflowService: service,
    } as never)
    // A harness run is a workflow whose graph is one call to `runBody`, a wire
    // method this run extension provides: the harness's steps are closures, which
    // a workflow's own wire does not take, so the extension records them as inline
    // steps of the run.
    const reviews: string[] = []
    let done = 0
    service.setRunExtension(
      (engine) =>
        ({
          attachRunContext: async () => {},
          detachRunContext: () => {},
          decorateRunWire: () => {},
          decorateWorkflowWire: (workflowWire: any, context: any) => {
            workflowWire.runBody = () =>
              runHarness({
                worktree,
                base: 'main',
                harness: verifierRunnableHarness,
                services: {},
                workflow: {
                  getRun: workflowWire.getRun,
                  approval: workflowWire.approval,
                  do: async (
                    stepName: string,
                    fn: () => unknown,
                    options: unknown
                  ) => {
                    engine.verifyStepName(stepName)
                    return engine.inlineStep(
                      context.runId,
                      stepName,
                      fn,
                      options
                    )
                  },
                },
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
              })
            return { methods: ['runBody'] }
          },
          onBeforeRunFunc: async () => {},
          onAfterRunFunc: async () => {},
        }) as never
    )
    pikkuState(null, 'workflows', 'meta')[name] = {
      name,
      pikkuFuncId: name,
      source: 'dsl',
      graphHash: `${name}-hash`,
      wireMethods: ['runBody'],
      entryNodeIds: ['run'],
      nodes: {
        run: {
          nodeId: 'run',
          flow: 'wireCall',
          method: 'runBody',
          args: [],
          outputVar: 'result',
          next: 'out',
        },
        out: { nodeId: 'out', flow: 'return', outputExpr: ['step', 'result'] },
      },
    } as never
    pikkuState(null, 'function', 'meta')[name] = {
      name,
      sessionless: true,
      permissions: [],
    } as never
    addWorkflow(name, { func: async () => undefined } as never)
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
  } finally {
    await rm(worktree, { recursive: true, force: true })
  }
})
