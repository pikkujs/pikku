import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import type {
  PikkuWorkflowService,
  WorkflowRunService,
  WorkflowSummary,
} from '@pikku/core/workflow'

/**
 * What the summary suite drives: a workflow service that writes runs, the run
 * service that reads them back, and a way to move a run's start (and last
 * update) into the past, which no public method can do.
 */
export interface WorkflowSummaryHarness {
  workflowService: PikkuWorkflowService
  runService: WorkflowRunService
  backdate: (runId: string, createdAt: Date, updatedAt?: Date) => Promise<void>
}

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const wire = { type: 'test' }

/**
 * Conformance suite for `getWorkflowSummary`, `clearRuns` and
 * `recountStorage`. Every test names its own workflows, so it holds against a
 * store other suites have already written to.
 */
export const defineWorkflowSummaryTests = (
  name: string,
  factory: () => Promise<WorkflowSummaryHarness>
): void => {
  describe(`WorkflowRunService summary [${name}]`, () => {
    let counter = 0
    const unique = (label: string) =>
      `summary-${label}-${Date.now().toString(36)}-${counter++}`

    const summaryOf = async (
      runService: WorkflowRunService,
      workflow: string,
      since = new Date(Date.now() - DAY)
    ): Promise<WorkflowSummary | undefined> =>
      (await runService.getWorkflowSummary({ since })).find(
        (summary) => summary.workflow === workflow
      )

    const finish = async (
      service: PikkuWorkflowService,
      workflow: string,
      status: 'completed' | 'failed' | 'cancelled',
      failedStep?: string
    ) => {
      const runId = await service.createRun(
        workflow,
        { order: 'synthetic-1' },
        false,
        'hash-summary',
        wire
      )
      const step = await service.insertStepState(
        runId,
        'reserve',
        'reserveStock',
        { sku: 'sku-1' }
      )
      await service.setStepResult(step.stepId, { reserved: true })
      if (failedStep) {
        const failed = await service.insertStepState(
          runId,
          failedStep,
          'chargeCard',
          { amount: 10 }
        )
        await service.setStepError(failed.stepId, new Error('card declined'))
      }
      await service.updateRunStatus(
        runId,
        status,
        status === 'completed' ? { ok: true } : undefined,
        status === 'failed'
          ? { name: 'Error', message: 'card declined' }
          : undefined
      )
      return runId
    }

    test('counts runs since `since` by status, and the ones running now', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('counts')

      await finish(workflowService, workflow, 'completed')
      await finish(workflowService, workflow, 'failed', 'charge')
      await finish(workflowService, workflow, 'failed', 'charge')
      const running = await workflowService.createRun(
        workflow,
        {},
        false,
        'hash-summary',
        wire
      )
      const old = await finish(workflowService, workflow, 'completed')
      await backdate(old, new Date(Date.now() - 10 * DAY))
      const oldRunning = await workflowService.createRun(
        workflow,
        {},
        false,
        'hash-summary',
        wire
      )
      await backdate(oldRunning, new Date(Date.now() - 10 * DAY))

      const summary = await summaryOf(runService, workflow)
      assert.ok(summary, 'the workflow is listed')
      assert.equal(summary.counts.completed, 1)
      assert.equal(summary.counts.failed, 2)
      assert.equal(summary.counts.running, 1, 'only the run started since')
      assert.equal(summary.counts.suspended, 0)
      assert.equal(summary.counts.compensation_failed, 0)
      assert.equal(summary.total, 4)
      assert.equal(summary.runningNow, 2, 'running, whenever it started')
      assert.ok(summary.lastStartedAt)
      assert.ok(Date.now() - Date.parse(summary.lastStartedAt) < HOUR)

      assert.equal(summary.failedSteps.length, 1)
      assert.equal(summary.failedSteps[0]!.stepName, 'charge')
      assert.equal(summary.failedSteps[0]!.count, 2)
      assert.ok(!Number.isNaN(Date.parse(summary.failedSteps[0]!.latestAt)))

      assert.ok(running)
    })

    test('a workflow with nothing since `since` and nothing running is not listed', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('quiet')
      const old = await finish(workflowService, workflow, 'completed')
      await backdate(old, new Date(Date.now() - 10 * DAY))

      const summary = await summaryOf(runService, workflow)
      // Listed for its storage counter if the store keeps one, never for counts.
      if (summary) {
        assert.equal(summary.total, 0)
        assert.equal(summary.runningNow, 0)
      }
    })

    test('storage is counted as runs are written', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('storage')
      await finish(workflowService, workflow, 'completed')
      await finish(workflowService, workflow, 'failed', 'charge')

      const storage = (await summaryOf(runService, workflow))?.storage
      assert.ok(storage, 'a counter exists for a workflow written to')
      assert.equal(storage.runs, 2)
      assert.ok(storage.bytes > 0)
      assert.ok((storage.growthBytesPerDay ?? 0) > 0)
      assert.equal(storage.countedSince, new Date().toISOString().slice(0, 10))
    })

    test('slow running runs are the ones past three times the median', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('slow')
      const now = Date.now()
      for (let i = 0; i < 3; i++) {
        const runId = await finish(workflowService, workflow, 'completed')
        await backdate(
          runId,
          new Date(now - HOUR - 60_000),
          new Date(now - HOUR)
        )
      }
      const slow = await workflowService.createRun(
        workflow,
        {},
        false,
        'hash-summary',
        wire
      )
      await backdate(slow, new Date(now - 30 * 60_000))
      await workflowService.createRun(workflow, {}, false, 'hash-summary', wire)

      const summary = await summaryOf(runService, workflow)
      assert.ok(summary?.slowRunning, 'a median exists')
      assert.ok(Math.abs(summary.slowRunning.medianDurationMs - 60_000) < 2_000)
      assert.equal(
        summary.slowRunning.thresholdMs,
        summary.slowRunning.medianDurationMs * 3
      )
      assert.equal(summary.slowRunning.count, 1)
      assert.deepEqual(summary.slowRunning.runIds, [slow])
    })

    test('no completed run, no slowRunning', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('noslow')
      await workflowService.createRun(workflow, {}, false, 'hash-summary', wire)
      const summary = await summaryOf(runService, workflow)
      assert.ok(summary)
      assert.equal(summary.slowRunning, undefined)
    })

    test('clearRuns deletes only finished runs older than the date', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('clear')
      const other = unique('clear-other')
      const tenDaysAgo = new Date(Date.now() - 10 * DAY)

      const oldCompleted = await finish(workflowService, workflow, 'completed')
      const oldFailed = await finish(
        workflowService,
        workflow,
        'failed',
        'charge'
      )
      const oldCancelled = await finish(workflowService, workflow, 'cancelled')
      const oldRunning = await workflowService.createRun(
        workflow,
        {},
        false,
        'hash-summary',
        wire
      )
      const oldSuspended = await workflowService.createRun(
        workflow,
        {},
        false,
        'hash-summary',
        wire
      )
      await workflowService.updateRunStatus(oldSuspended, 'suspended')
      const recent = await finish(workflowService, workflow, 'completed')
      const otherOld = await finish(workflowService, other, 'completed')
      for (const runId of [
        oldCompleted,
        oldFailed,
        oldCancelled,
        oldRunning,
        oldSuspended,
        otherOld,
      ]) {
        await backdate(runId, tenDaysAgo)
      }
      const before = (await summaryOf(runService, workflow))?.storage

      const kept = await runService.clearRuns({
        workflowName: workflow,
        olderThan: new Date(Date.now() - DAY),
        keepFailed: true,
      })
      assert.equal(kept, 2, 'the completed and the cancelled run')
      assert.equal(await runService.getRun(oldCompleted), null)
      assert.equal(await runService.getRun(oldCancelled), null)
      assert.deepEqual(await runService.getRunSteps(oldCompleted), [])
      assert.ok(await runService.getRun(oldFailed), 'keepFailed keeps it')

      const deleted = await runService.clearRuns({
        workflowName: workflow,
        olderThan: new Date(Date.now() - DAY),
      })
      assert.equal(deleted, 1, 'the failed run')
      assert.equal(await runService.getRun(oldFailed), null)

      assert.ok(await runService.getRun(oldRunning), 'never a running run')
      assert.ok(await runService.getRun(oldSuspended), 'never a suspended run')
      assert.ok(await runService.getRun(recent), 'never a recent run')
      assert.ok(await runService.getRun(otherOld), 'never another workflow')

      const after = (await summaryOf(runService, workflow))?.storage
      if (before && after) {
        assert.equal(after.runs, before.runs - 3)
        assert.ok(after.bytes < before.bytes, 'deleted bytes are taken off')
        assert.ok(after.bytes > 0, 'the remaining runs still count')
      }
    })

    test('recountStorage measures the runs and drops countedSince', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('recount')
      await finish(workflowService, workflow, 'completed')
      await finish(workflowService, workflow, 'failed', 'charge')
      const counted = (await summaryOf(runService, workflow))?.storage

      const result = await runService.recountStorage({ workflowName: workflow })
      assert.equal(result.workflows, 1)

      const storage = (await summaryOf(runService, workflow))?.storage
      assert.ok(storage)
      assert.equal(storage.runs, 2)
      assert.equal(storage.countedSince, undefined)
      assert.ok(storage.bytes > 0)
      if (counted) {
        // Written and measured agree to within what overwrites add.
        assert.ok(storage.bytes <= counted.bytes)
        assert.ok(storage.bytes >= counted.bytes / 2)
      }
    })
  })
}
