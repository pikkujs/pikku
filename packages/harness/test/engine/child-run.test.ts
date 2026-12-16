import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { pikkuState } from '@pikku/core/state'
import { addWorkflow } from '@pikku/core/workflow'
import { runHarness, type HarnessResult } from '../../src/engine/engine.js'
import { harnessRunExtension } from '../../src/engine/host.js'
import { registerHarnessWorkflow } from './harness-host.js'
import { removeThrowaways, throwawayRepo, workflowRun } from './test-support.js'
import { gitIn } from '../../src/engine/git.js'

const NO_RPC = undefined as never

after(removeThrowaways)

/** A DSL workflow with one step, which runs `child` as a child workflow. */
const registerParent = (name: string, child: string) => {
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source: 'dsl',
    graphHash: `${name}-hash`,
    entryNodeIds: ['build'],
    nodes: {
      build: {
        nodeId: 'build',
        stepName: 'build',
        rpcName: child,
        inputExpr: ['data'],
        outputVar: 'built',
        next: 'out',
      },
      out: { nodeId: 'out', flow: 'return', outputExpr: ['step', 'built'] },
    },
  } as never
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    sessionless: true,
    permissions: [],
  } as never
  addWorkflow(name, { func: async () => undefined } as never)
}

const services = (service: InMemoryWorkflowService) =>
  pikkuState(null, 'package', 'singletonServices', {
    logger: { error() {}, info() {}, warn() {}, debug() {} },
    sessionStore: { get: async (userId: string) => ({ userId }) },
    workflowService: service,
  } as never)

test('a harness workflow runs to completion as a step of a DSL workflow', async () => {
  const repo = await throwawayRepo({ 'src/a.ts': 'export const a = 1\n' })
  await gitIn(repo)(['checkout', '-q', '-b', 'changeset/test'])
  const service = new InMemoryWorkflowService()
  services(service)
  let asked = 0
  service.addRunExtension(
    harnessRunExtension(() => ({
      worktree: repo,
      base: 'main',
      changeId: 'chg_child',
      services: {},
      tools: {},
      harness: { name: 'plain', gates: [] },
      agent: async () => {
        asked++
        return { outcome: 'done' }
      },
      markDone: async () => {},
    }))
  )
  registerHarnessWorkflow('childHarness', 'plain')
  registerParent('parentOfHarness', 'childHarness')

  let runId = ''
  await service.startWorkflow('parentOfHarness', {}, { type: 'http' }, NO_RPC, {
    inline: true,
    onRunCreated: (id) => void (runId = id),
  })

  const parent = (await service.getRun(runId))!
  assert.equal(parent.status, 'completed', JSON.stringify(parent.error))
  const result = parent.output as HarnessResult
  assert.equal(result.status, 'done')
  assert.equal(asked, 1)
  const [step] = (await service.getRunSteps(runId)).filter(
    (s) => s.stepName === 'build'
  )
  const child = (await service.getRun(step.childRunId!))!
  assert.equal(child.wire?.type, 'workflow')
})

test('runHarness is still refused in a run that is neither a harness run nor a harness workflow', async () => {
  await assert.rejects(
    workflowRun(
      (workflow) =>
        runHarness({
          worktree: '/nowhere',
          base: 'main',
          changeId: 'chg_x',
          services: {},
          tools: {},
          harness: { name: 'plain', gates: [] },
          agent: async () => ({ outcome: 'done' }),
          workflow,
          markDone: async () => {},
        }),
      { type: 'workflow' }
    ),
    /runs only in a harness run/
  )
})
