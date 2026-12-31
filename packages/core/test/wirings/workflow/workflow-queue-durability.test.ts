import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { pikkuState } from '../../../src/pikku-state.js'
import { RPCNotFoundError } from '../../../src/wirings/rpc/rpc-runner.js'

let h: QueuedWorkflowHarness

beforeEach(() => {
  h = new QueuedWorkflowHarness(new InMemoryWorkflowService())
})

const holdRetry = (stepName: string) => {
  let retry: (typeof h.queue)[number] | undefined
  h.dropWhen = (job) => {
    if (job.data.stepName !== stepName || job.attempt !== 2) return false
    retry = job
    return true
  }
  return async () => {
    assert.ok(retry)
    h.dropWhen = undefined
    h.queue.push(retry)
    await h.pump()
  }
}

describe('queued step delivery through the orchestrator', () => {
  test('a rejected dispatch leaves the run ready for the next orchestration', async () => {
    h.register('send', h.ok('sent'))
    h.defineDsl('flow', (w) => w.do('Send', 'send', {}))
    h.rejectAddWhen = (_, data) => data.stepName === 'Send'
    const id = await h.start('flow')
    assert.equal((await h.run(id)).status, 'running')
    assert.equal((await h.ws.getStepState(id, 'Send')).status, 'pending')

    h.rejectAddWhen = undefined
    await h.ws.resumeWorkflow(id)
    await h.pump()
    assert.equal((await h.run(id)).output, 'sent')
    assert.deepEqual(h.log, ['do:send'])
  })

  test('a lost wake after a committed result retries the wake alone', async () => {
    h.register('send', h.ok('sent'))
    h.defineDsl('flow', (w) => w.do('Send', 'send', {}, { retries: 1 }))
    let lost = false
    h.rejectAddWhen = (_, data) => {
      if (lost || data.stepName || !h.log.length) return false
      lost = true
      return true
    }

    const id = await h.start('flow')
    assert.equal(lost, true)
    assert.deepEqual(h.log, ['do:send'])
    assert.equal((await h.run(id)).output, 'sent')
    assert.equal((await h.ws.getStepState(id, 'Send')).attemptCount, 1)
  })

  test('a sibling wake during backoff cannot exhaust another step’s retries', async () => {
    let calls = 0
    h.register('flaky', {
      forward: () => {
        if (++calls === 1) throw new Error('try again')
        return 'sent'
      },
    })
    h.register('other', h.ok('done'))
    h.defineDsl('flow', (w) =>
      Promise.all([
        w.do('Send', 'flaky', {}, { retries: 1, retryDelay: '10s' }),
        w.do('Other', 'other', {}),
      ])
    )
    const retry = holdRetry('Send')
    const id = await h.start('flow')
    assert.equal((await h.run(id)).status, 'running')

    await retry()
    assert.deepEqual((await h.run(id)).output, ['sent', 'done'])
    assert.equal(calls, 2)
  })

  test('a replay during a compensation retry leaves the unwind open', async () => {
    let calls = 0
    h.register('reserve', {
      ...h.ok(),
      compensate: () => {
        if (++calls === 1) throw new Error('try again')
      },
    })
    h.defineDsl('flow', async (w) => {
      await w.do('Reserve', 'reserve', {}, { retries: 1 })
      throw new Error('undo')
    })
    const retry = holdRetry('Reserve:compensate')
    const id = await h.start('flow')
    await h.ws.resumeWorkflow(id)
    await h.pump()
    assert.equal((await h.run(id)).status, 'compensating')

    await retry()
    assert.equal((await h.run(id)).status, 'compensated')
    assert.equal(calls, 2)
  })

  test('a failed child has no queue retry waiting for the parent step', async () => {
    h.register('broken', h.boom())
    h.defineDsl('child', (w) => w.do('Break', 'broken', {}, { retries: 0 }))
    h.defineDsl('flow', (w) => w.do('Child', 'child', {}))

    const id = await h.start('flow')
    assert.equal((await h.run(id)).status, 'failed')
  })
})

describe('cancelling while a step is queued', () => {
  test('a delayed worker cannot run a cancelled step', async () => {
    h.register('send', h.ok())
    h.defineDsl('flow', (w) => w.do('Send', 'send', {}))
    const { runId } = await h.ws.startWorkflow(
      'flow',
      {},
      { type: 'test' },
      h.rpc as never,
      { inline: true }
    )
    assert.equal(h.queue[0]?.data.stepName, 'Send')
    await h.ws.cancelRun(runId, h.rpc as never)
    await h.pump()
    assert.equal((await h.run(runId)).status, 'cancelled')
    assert.deepEqual(h.log, [])
  })

  test('cancellation while claiming a job skips the first attempt and its undo', async () => {
    class CancelDuringClaim extends InMemoryWorkflowService {
      protected override async claimStepForExecution(
        runId: string,
        stepName: string,
        rpcName: string,
        leaseMs: number
      ) {
        const claim = await super.claimStepForExecution(
          runId,
          stepName,
          rpcName,
          leaseMs
        )
        if (stepName === 'Ship') await this.cancelRun(runId, h.rpc as never)
        return claim
      }
    }
    h = new QueuedWorkflowHarness(new CancelDuringClaim())
    h.register('ship', h.undoable())
    h.defineDsl('flow', (w) => w.do('Ship', 'ship', {}))

    const id = await h.start('flow')
    assert.equal((await h.run(id)).status, 'cancelled')
    assert.deepEqual(h.log, [])
  })

  test('only already executed work is undone, even with a delayed compensatable step', async () => {
    h.register('reserve', { ...h.undoable(), queued: false })
    h.register('ship', h.undoable())
    h.defineDsl('flow', async (w) => {
      await w.do('Reserve', 'reserve', {})
      await w.do('Ship', 'ship', {})
    })
    const { runId } = await h.ws.startWorkflow(
      'flow',
      {},
      { type: 'test' },
      h.rpc as never,
      { inline: true }
    )
    assert.equal(h.queue[0]?.data.stepName, 'Ship')
    await h.ws.cancelRun(runId, h.rpc as never)
    await h.pump()
    assert.equal((await h.run(runId)).status, 'compensated')
    assert.deepEqual(h.log, ['do:reserve', 'undo:reserve'])
  })
})

for (const queued of [true, false]) {
  test(`a missing nested RPC does not re-run the outer step (queued=${queued})`, async () => {
    h.register('charge@v1', {
      queued,
      forward: () => {
        throw new RPCNotFoundError('receipt@v1')
      },
    })
    h.defineDsl('checkout', (w) =>
      w.do('Charge', 'charge@v1', {}, { retries: 0 })
    )
    const id = await h.start('checkout')
    assert.equal((await h.run(id)).status, 'failed')
    assert.deepEqual(h.log, ['do:charge@v1'])
  })

  test(`restoring a missing RPC preserves a business retry (queued=${queued})`, async () => {
    let calls = 0
    h.register('charge@v1', {
      queued,
      forward: () => {
        if (++calls === 1) throw new RPCNotFoundError('charge@v1')
        if (calls === 2) throw new Error('transient')
        return 'paid'
      },
    })
    h.defineDsl('checkout', (w) =>
      w.do('Charge', 'charge@v1', {}, { retries: 1 })
    )
    const id = await h.start('checkout')
    await h.ws.resumeWorkflow(id)
    await h.pump()
    assert.equal((await h.run(id)).output, 'paid')
    assert.equal(calls, 3)
  })

  test(`restore missing pinned RPC with zero retries (queued=${queued})`, async () => {
    h.register('prepare', h.ok())
    h.register('charge@v1', {
      queued,
      forward: () => {
        throw new RPCNotFoundError('charge@v1')
      },
    })
    h.defineDsl('checkout', async (w) => {
      await w.do('Prepare', 'prepare', {})
      return w.do('Charge', 'charge@v1', {}, { retries: 0 })
    })
    const id = await h.start('checkout')
    assert.equal((await h.run(id)).status, 'suspended')
    assert.equal((await h.run(id)).error?.code, 'RPC_NOT_FOUND')
    h.register('charge@v1', { queued, ...h.ok('paid') })
    await h.ws.resumeWorkflow(id)
    await h.pump()
    assert.equal((await h.run(id)).output, 'paid')
    assert.deepEqual(h.log, ['do:prepare', 'do:charge@v1', 'do:charge@v1'])
  })
}

test('resuming a missing target leaves its exhausted sibling alone', async () => {
  h.register('reserve', {
    queued: false,
    forward: () => {
      throw new RPCNotFoundError('reserve')
    },
  })
  h.register('charge', {
    queued: false,
    forward: () => {
      throw new RPCNotFoundError('receipt')
    },
  })
  h.defineGraph('parallel', 'reserve', { reserve: {}, charge: {} })
  pikkuState(null, 'workflows', 'meta').parallel!.entryNodeIds = [
    'reserve',
    'charge',
  ]
  const id = await h.start('parallel', {}, { type: 'test' }, { inline: true })
  assert.equal((await h.run(id)).status, 'suspended')
  h.register('reserve', { queued: false, ...h.ok() })
  await h.ws.resumeWorkflow(id)
  await h.pump()
  assert.equal(h.log.filter((call) => call === 'do:charge').length, 1)
  assert.equal((await h.ws.getStepState(id, 'reserve')).status, 'succeeded')
  assert.equal((await h.run(id)).status, 'failed')
})
