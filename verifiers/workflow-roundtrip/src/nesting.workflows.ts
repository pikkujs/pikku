import { pikkuWorkflowFunc, WorkflowCancelledException } from './stub.js'
import { Decision } from './schemas.js'

export const nestedTry = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    try {
      await workflow.do('Outer start', 'outerStart', {})
      try {
        await workflow.do('Inner', 'inner', {})
      } catch (inner) {
        await workflow.do('Inner failed', 'innerFailed', { m: inner.message })
        throw new Error('rethrown')
      }
      await workflow.do('Outer end', 'outerEnd', {})
    } catch (outer) {
      if (outer.status === 404) {
        await workflow.do('Missing', 'missing', {})
      } else {
        await workflow.do('Broken', 'broken', {})
      }
    }
    await workflow.do('Finally after', 'finallyAfter', {})
  },
})

export const tryInArm = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.safe) {
      try {
        await workflow.do('Safe call', 'safeCall', {})
      } catch (e) {
        await workflow.do('Safe failed', 'safeFailed', { why: e.message })
      }
    } else {
      await workflow.do('Unsafe', 'unsafe', {})
    }
    await workflow.do('Join', 'join', {})
  },
})

export const nestedLoops = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    for (const row of data.rows) {
      for (const cell of row.cells) {
        await workflow.do(`Cell ${row.id} ${cell.id}`, 'cell', { cell })
        if (cell.slow) {
          await workflow.sleep(`Slow ${row.id} ${cell.id}`, 100)
        }
      }
      await workflow.do(`Row ${row.id}`, 'row', { row })
    }
    await workflow.do('Total', 'total', {})
  },
})

export const loopWithBranchesAndWaits = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    let failures = 0
    for (const job of data.jobs) {
      const started = await workflow.do(`Start ${job.id}`, 'start', {
        id: job.id,
      })
      const done = await workflow.waitFor(`Wait ${job.id}`, {
        check: 'checkJob',
        input: { id: started.id },
        until: (r) => r.state === 'done',
        every: '1s',
        timeout: '1m',
      })
      if (done.failed) {
        failures += 1
        await workflow.suspend('operator look')
      } else if (done.partial) {
        await Promise.all([
          workflow.do(`Notify ${job.id}`, 'notify', {}),
          workflow.do(`Archive ${job.id}`, 'archive', {}),
        ])
      } else {
        await workflow.milestone('job ok')
      }
    }
    return { failures }
  },
})

export const approvalInArm = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.amount > 100) {
      const gate = await workflow.approval('large refund', {
        approvers: 'finance',
        schema: Decision,
      })
      if (!gate.approved) {
        throw new WorkflowCancelledException('refund denied')
      }
    }
    return await workflow.do('Refund', 'refund', { amount: data.amount })
  },
})

export const returnInArms = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.a) {
      return { a: true }
    } else if (data.b) {
      const b = await workflow.do('B', 'b', {})
      return b
    }
    switch (data.c) {
      case 1:
        return { c: 1 }
      case 2:
        await workflow.do('Two', 'two', {})
        break
    }
    return { done: true }
  },
})

export const parallelBodyAfters = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    let total = 0
    let log = []
    let stats = { ok: 0, bad: { n: 0 } }
    await Promise.all(
      data.items.map(async (item, n) => {
        const r = await workflow.do(`Item ${n}`, 'item', { item, n })
        total += r.amount
        log.push(r.id, item.id)
        stats.bad.n = total
      })
    )
    return { total, log, stats }
  },
})

export const stateInLoops = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    let seen = []
    let sum = 0
    for (const item of data.items) {
      const price = item.price * 2
      sum += price
      seen.push(item.id)
      if (sum > data.limit) {
        await workflow.do(`Over ${item.id}`, 'over', { sum })
      }
    }
    await workflow.do('Summary', 'summary', { seen, sum })
  },
})

export const resultAssignedLater = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    let result
    result = await workflow.do('Compute', 'compute', { n: data.n })
    await workflow.do('Report', 'report', { result })
    let other = await workflow.do('Other', 'other', {})
    return { result, other }
  },
})
