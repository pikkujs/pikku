import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { addFunction } from '../../../src/function/function-runner.js'
import { ContextAwareRPCService } from '../../../src/wirings/rpc/rpc-runner.js'
import { defineBodyWorkflow } from '../../support/body-workflow.js'

/**
 * A parent that starts one child run per item at once (`Promise.all` over
 * `workflow.do` steps naming a workflow) and goes on only when every child has
 * ended: the shape of an intake gathering each of a project's references before
 * one planner reads them all.
 */
const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

let spans: { id: string; start: number; end: number }[]

const functionMeta = (name: string) => {
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    sessionless: true,
    permissions: [],
    inputSchemaName: null,
    outputSchemaName: null,
  } as any
}

const realRpc = () => {
  const services = pikkuState(null, 'package', 'singletonServices') as any
  return new ContextAwareRPCService(services, {}, { requiresAuth: false })
}

const childrenOf = async (ws: InMemoryWorkflowService, parentRunId: string) => {
  const children: any[] = []
  for (const id of (ws as any).runs.keys()) {
    const run = await ws.getRun(id)
    if (run?.wire?.parentRunId === parentRunId) children.push(run)
  }
  return children
}

beforeEach(() => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', {
    logger: silentLogger,
  } as any)
  spans = []

  addFunction('gatherOne', {
    func: async (_s: any, { id, ms }: { id: string; ms: number }) => {
      const start = Date.now()
      await new Promise((r) => setTimeout(r, ms))
      spans.push({ id, start, end: Date.now() })
      if (id === 'broken') throw new Error(`could not gather ${id}`)
      return { id, gathered: true }
    },
  } as any)
  functionMeta('gatherOne')

  defineBodyWorkflow('gatherReference', (workflow, data) =>
    workflow.do('Gather', 'gatherOne', data, { retries: 0 })
  )
})

const startParent = async (ids: string[]) => {
  defineBodyWorkflow('intake', async (workflow, { ids }) => {
    const gathered = await Promise.all(
      ids.map((id: string) =>
        workflow.do(
          `gather:${id}`,
          'gatherReference',
          { id, ms: 150 },
          { retries: 0 }
        )
      )
    )
    const plan = await workflow.do('Plan', 'planFrom', { gathered })
    return { plan }
  })
  addFunction('planFrom', {
    func: async (_s: any, { gathered }: any) => ({
      from: gathered.map((g: any) => g.id),
      plannedAt: Date.now(),
    }),
  } as any)
  functionMeta('planFrom')

  const ws = new InMemoryWorkflowService()
  let runId = ''
  await ws
    .startWorkflow('intake', { ids }, { type: 'test' }, realRpc() as any, {
      inline: true,
      onRunCreated: (id) => (runId = id),
    })
    .catch(() => {})
  return { ws, runId }
}

describe('a parent that starts several child runs at once', () => {
  test('every child runs, they overlap, and the parent goes on only when all have ended', async () => {
    const { ws, runId } = await startParent(['site-a', 'site-b', 'site-c'])
    const parent = (await ws.getRun(runId))!
    const children = await childrenOf(ws, runId)

    assert.equal(parent.error?.message, undefined)
    assert.equal(parent.status, 'completed')
    assert.equal(children.length, 3, 'one child run per reference')
    assert.ok(children.every((c) => c.status === 'completed'))
    assert.deepEqual(
      (parent.output as any).plan.from,
      ['site-a', 'site-b', 'site-c'],
      'the planner gets every result, in the order asked'
    )

    const firstEnd = Math.min(...spans.map((s) => s.end))
    const lastStart = Math.max(...spans.map((s) => s.start))
    assert.ok(
      lastStart < firstEnd,
      `the children ran one after another, not at once: ${JSON.stringify(spans)}`
    )
    const lastEnd = Math.max(...spans.map((s) => s.end))
    assert.ok(
      (parent.output as any).plan.plannedAt >= lastEnd,
      'the planner ran before every child had ended'
    )
  })

  test('one child failing fails the parent, and the planner never runs', async () => {
    const { ws, runId } = await startParent(['site-a', 'broken', 'site-c'])
    const parent = (await ws.getRun(runId))!
    const children = await childrenOf(ws, runId)

    assert.ok(['failed', 'compensated'].includes(parent.status), parent.status)
    assert.match(parent.error?.message ?? '', /could not gather broken/)
    assert.equal(children.length, 3)
    assert.equal(
      (await ws.getStepState(runId, 'Plan').catch(() => null))?.status ??
        'never',
      'never',
      'the planner ran although a reference failed'
    )
  })
})
