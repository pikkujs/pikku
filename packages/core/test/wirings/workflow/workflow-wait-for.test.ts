import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { addWorkflow } from '../../../src/wirings/workflow/dsl/workflow-runner.js'

let checks: unknown[]
let readyAfter: number

const rpc = {
  rpcWithWire: async (_rpcName: string, data: any) => {
    checks.push(data)
    return { placed: checks.length >= readyAfter, attempt: checks.length }
  },
}

const defineWorkflow = (
  name: string,
  body: (workflow: any) => Promise<unknown>
) => {
  pikkuState(null, 'rpc', 'meta').checkHost = 'checkHost'
  pikkuState(null, 'function', 'meta').checkHost = {
    name: 'checkHost',
    pikkuFuncId: 'checkHost',
    sessionless: true,
    permissions: [],
  } as any
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source: 'dsl',
    graphHash: `${name}-hash`,
  } as any
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    sessionless: true,
    permissions: [],
  } as any
  addWorkflow(name, {
    func: async (_s: any, _d: any, wire: any) => body(wire.workflow),
  } as any)
}

const runToEnd = async (name: string) => {
  const ws = new InMemoryWorkflowService()
  const { runId } = await ws.startWorkflow(
    name,
    {},
    { type: 'test' },
    rpc as any,
    { inline: true }
  )
  for (let i = 0; i < 200; i++) {
    const run = await ws.getRun(runId)
    if (run && run.status !== 'running') return { ws, runId, run }
    await new Promise((r) => setTimeout(r, 10))
  }
  return { ws, runId, run: await ws.getRun(runId) }
}

const waiter = (timeout: string) => async (workflow: any) =>
  workflow.waitFor('Wait for host', {
    check: 'checkHost',
    input: { projectId: 'p1' },
    until: (r: any) => r.placed,
    every: '5ms',
    timeout,
  })

beforeEach(() => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', {
    logger: { error() {}, info() {}, warn() {}, debug() {} },
  } as any)
  checks = []
})

describe('workflow.waitFor', () => {
  test('checks until the condition holds, once per attempt, across sleeps', async () => {
    readyAfter = 3
    defineWorkflow('waits', waiter('1s'))
    const { run, ws, runId } = await runToEnd('waits')
    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.deepEqual(run?.output, {
      timedOut: false,
      result: { placed: true, attempt: 3 },
      attempts: 3,
    })
    assert.equal(checks.length, 3, 'each attempt calls the check exactly once')
    const names = (await ws.getRunSteps(runId)).map((s: any) => s.stepName)
    assert.deepEqual(names, [
      'Wait for host #1',
      'Wait for host #1 wait',
      'Wait for host #2',
      'Wait for host #2 wait',
      'Wait for host #3',
    ])
  })

  test('a timeout is a result, with the last attempt', async () => {
    readyAfter = Infinity
    defineWorkflow('gives-up', waiter('12ms'))
    const { run, ws, runId } = await runToEnd('gives-up')
    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.deepEqual(run?.output, {
      timedOut: true,
      result: { placed: false, attempt: 3 },
      attempts: 3,
    })
    assert.equal(checks.length, 3)
    assert.equal(
      (await ws.getRunSteps(runId)).at(-1)?.stepName,
      'Wait for host #3',
      'no pause after the last attempt'
    )
  })

  test('a check that is ready at once does not sleep', async () => {
    readyAfter = 1
    defineWorkflow('ready', waiter('1s'))
    const { run, ws, runId } = await runToEnd('ready')
    assert.equal((run?.output as any)?.attempts, 1)
    assert.deepEqual(
      (await ws.getRunSteps(runId)).map((s: any) => s.stepName),
      ['Wait for host #1']
    )
  })
})
