import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryAgentRunStateService } from '../../src/services/in-memory-agent-run-state-service.js'
import type { CreateRunInput } from '../../src/services/agent-run-state-service.js'

/** An approval expiry far enough ahead that no test outlives it. */
const LIVE = new Date(Date.now() + 60 * 60 * 1000)

const suspendedOn = (
  toolCallId: string,
  expiresAt: Date | null = LIVE
): CreateRunInput => ({
  agentName: 'agent',
  threadId: 'thread',
  resourceId: 'resource',
  status: 'suspended',
  suspendReason: 'approval',
  pendingApprovals: [
    {
      type: 'tool-call',
      toolCallId,
      toolName: 'refund',
      args: {},
      expiresAt: expiresAt ?? undefined,
    },
  ],
  usage: { inputTokens: 0, outputTokens: 0, model: 'test' },
  createdAt: new Date(),
  updatedAt: new Date(),
})

describe('InMemoryAgentRunStateService.resolveApproval', () => {
  test('claims only an approval pending on the named run', async () => {
    const store = new InMemoryAgentRunStateService()
    const runA = await store.createRun(suspendedOn('tc-a'))
    const runB = await store.createRun(suspendedOn('tc-b'))

    assert.equal(
      await store.resolveApproval({
        runId: runA,
        toolCallId: 'tc-b',
        status: 'approved',
      }),
      false,
      "run A cannot claim run B's approval"
    )
    assert.equal((await store.getRun(runB))?.pendingApprovals?.length, 1)

    assert.equal(
      await store.resolveApproval({
        runId: runB,
        toolCallId: 'tc-b',
        status: 'approved',
      }),
      true
    )
    assert.equal(
      await store.resolveApproval({
        runId: runB,
        toolCallId: 'tc-b',
        status: 'approved',
      }),
      false,
      'a second claim of the same approval loses'
    )
  })

  test('refuses an approval past its expiry, and one with none recorded', async () => {
    const store = new InMemoryAgentRunStateService()
    const expired = await store.createRun(
      suspendedOn('tc-expired', new Date(Date.now() - 1))
    )
    const unstamped = await store.createRun(suspendedOn('tc-unstamped', null))

    assert.equal(
      await store.resolveApproval({
        runId: expired,
        toolCallId: 'tc-expired',
        status: 'approved',
      }),
      false
    )
    assert.equal(
      await store.resolveApproval({
        runId: unstamped,
        toolCallId: 'tc-unstamped',
        status: 'approved',
      }),
      false,
      'an approval saved before approvals expired is refused'
    )
  })
})

describe('InMemoryAgentRunStateService snapshots', () => {
  test('only suspended runs expose a claimable tool call', async () => {
    const store = new InMemoryAgentRunStateService()
    for (const status of [
      'running',
      'completed',
      'failed',
      'interrupted',
    ] as const) {
      const toolCallId = 'call-' + status
      const runId = await store.createRun(suspendedOn(toolCallId))
      await store.updateRun(runId, { status })
      assert.equal(await store.findRunByToolCallId(toolCallId), null)
      assert.equal(
        await store.resolveApproval({ runId, toolCallId, status: 'denied' }),
        false
      )
      assert.equal((await store.getRun(runId))?.pendingApprovals?.length, 1)
    }
  })

  test('an update can change progress but the stored identity stays fixed', async () => {
    const store = new InMemoryAgentRunStateService()
    const original = suspendedOn('old')
    const created = original.createdAt.getTime()
    const runId = await store.createRun(original)
    const update = suspendedOn('new')
    await store.updateRun(runId, {
      runId: 'other',
      threadId: 'another thread',
      resourceId: 'another resource',
      agentName: 'another agent',
      createdAt: new Date(0),
      pendingApprovals: update.pendingApprovals,
      usage: update.usage,
    })
    update.pendingApprovals!.length = 0
    update.usage.inputTokens = 100
    const run = await store.getRun(runId)
    assert.ok(run)
    assert.equal(run.runId, runId)
    assert.equal(run.threadId, original.threadId)
    assert.equal(run.agentName, original.agentName)
    assert.equal(run.resourceId, original.resourceId)
    assert.equal(run.createdAt.getTime(), created)
    assert.equal(run.pendingApprovals?.[0]?.toolCallId, 'new')
    assert.equal(run.usage.inputTokens, 0)
    assert.equal((await store.getRunsByThread(original.threadId)).length, 1)
  })

  test('an inspection cannot change which approval a run can claim', async () => {
    const store = new InMemoryAgentRunStateService()
    const input = suspendedOn('dispatch')
    const runId = await store.createRun(input)
    const lookup = await store.findRunByToolCallId('dispatch')
    assert.ok(lookup)
    const [listed] = await store.getRunsByThread(input.threadId)
    assert.ok(listed)
    const inspected = await store.getRun(runId)
    assert.ok(inspected)
    input.pendingApprovals!.length = 0
    lookup.approval.expiresAt?.setTime(0)
    lookup.run.status = 'completed'
    listed.pendingApprovals!.length = 0
    inspected.pendingApprovals![0]!.toolCallId = 'edited'
    const claim = { runId, toolCallId: 'dispatch', status: 'approved' } as const
    const results = await Promise.all([
      store.resolveApproval(claim),
      store.resolveApproval({ ...claim, status: 'denied' }),
    ])
    assert.equal(results.filter(Boolean).length, 1)
    assert.equal(await store.findRunByToolCallId('dispatch'), null)
    assert.equal(await store.resolveApproval(claim), false)
    assert.equal(inspected.pendingApprovals?.[0]?.toolCallId, 'edited')
  })

  test('appending a grade preserves what was stored even after a later inspection', async () => {
    const store = new InMemoryAgentRunStateService()
    const runId = await store.createRun({
      ...suspendedOn('graded'),
      status: 'completed',
      pendingApprovals: [],
    })
    const grade = {
      runId,
      scorerName: 'coverage',
      score: 1,
      metadata: { checks: ['one'] },
    }
    await store.saveScore(grade)
    grade.metadata.checks.push('two')
    await store.saveScore({ ...grade, score: 2 })
    const [entry] = await store.getScores(runId)
    assert.ok(entry)
    entry.createdAt.setTime(0)
    entry.score = 3
    entry.metadata!.checks = []
    const [first, second] = await store.getScores(runId)
    assert.ok(first && second)
    assert.equal(first.score, 1)
    assert.ok(first.createdAt.getTime() > 0)
    assert.deepEqual(first.metadata, { checks: ['one'] })
    assert.equal(second.score, 2)
    assert.deepEqual(second.metadata, { checks: ['one', 'two'] })
  })
})
