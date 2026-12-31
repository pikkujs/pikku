import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { BadRequestError } from '@pikku/core/errors'
import { CANCELLED_CLEANUP_GRACE_MS } from '@pikku/core/workflow'
import type {
  PikkuWorkflowService,
  WorkflowRunPageOptions,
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
        await backdate(runId, tenDaysAgo, tenDaysAgo)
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

    test('clearRuns takes the run state with the run, so a reused id starts empty', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('clear-state')
      const runId = `${workflow}-run`
      await workflowService.createRun(
        workflow,
        {},
        false,
        'hash-summary',
        wire,
        {
          runId,
        }
      )
      await workflowService.updateRunState(runId, 'cart', { items: 3 })
      await workflowService.updateRunStatus(runId, 'completed', { ok: true })
      await backdate(runId, new Date(Date.now() - 10 * DAY))

      const deleted = await runService.clearRuns({
        workflowName: workflow,
        olderThan: new Date(Date.now() - DAY),
      })
      assert.equal(deleted, 1)

      await workflowService.createRun(
        workflow,
        {},
        false,
        'hash-summary',
        wire,
        {
          runId,
        }
      )
      assert.deepEqual(await workflowService.getRunState(runId), {})
    })

    test('clearRuns leaves the steps of a longer run id alone', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('clear-prefix')
      const old = `${workflow}-order`
      const live = `${old}:123`
      for (const runId of [old, live]) {
        await workflowService.createRun(
          workflow,
          {},
          false,
          'hash-summary',
          wire,
          { runId }
        )
        const step = await workflowService.insertStepState(
          runId,
          'reserve',
          'reserveStock',
          { sku: 'sku-1' }
        )
        await workflowService.setStepResult(step.stepId, { reserved: true })
      }
      await workflowService.updateRunStatus(old, 'completed', { ok: true })
      await backdate(old, new Date(Date.now() - 10 * DAY))
      await backdate(live, new Date(Date.now() - 10 * DAY))

      const deleted = await runService.clearRuns({
        workflowName: workflow,
        olderThan: new Date(Date.now() - DAY),
      })
      assert.equal(deleted, 1)
      assert.equal(await runService.getRun(old), null)
      assert.ok(await runService.getRun(live), 'the running run stays')
      assert.deepEqual(
        (await runService.getRunSteps(live)).map((step) => step.stepName),
        ['reserve'],
        'and so do its steps'
      )
    })

    test('clearRuns leaves a just-cancelled run until the grace period has passed', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('clear-cancelled-grace')
      const runId = await finish(workflowService, workflow, 'cancelled')
      // Started long ago, cancelled just now: its unwind may not have begun.
      await backdate(runId, new Date(Date.now() - 10 * DAY), new Date())
      assert.equal(
        await runService.clearRuns({
          workflowName: workflow,
          olderThan: new Date(Date.now() - DAY),
        }),
        0
      )
      assert.ok(await runService.getRun(runId))

      await backdate(
        runId,
        new Date(Date.now() - 10 * DAY),
        new Date(Date.now() - CANCELLED_CLEANUP_GRACE_MS - 60_000)
      )
      assert.equal(
        await runService.clearRuns({
          workflowName: workflow,
          olderThan: new Date(Date.now() - DAY),
        }),
        1
      )
    })

    test('an empty run id filters to that run, not to every run', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('empty-id')
      await workflowService.createRun(workflow, {}, false, 'hash-summary', wire)
      const page = await runService.listRunPage({
        workflowName: workflow,
        runId: '',
      })
      assert.deepEqual(page.rows, [])
    })

    test('clearRuns never touches a compensating run', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('clear-compensating')
      const runId = await finish(workflowService, workflow, 'cancelled')
      await workflowService.updateRunStatus(runId, 'compensating')
      await backdate(runId, new Date(Date.now() - 10 * DAY))

      const deleted = await runService.clearRuns({
        workflowName: workflow,
        olderThan: new Date(Date.now() - DAY),
      })
      assert.equal(deleted, 0)
      assert.ok(await runService.getRun(runId))
      assert.equal((await runService.getRunSteps(runId)).length, 1)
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

  describe(`WorkflowRunService listRunPage [${name}]`, () => {
    let counter = 0
    const unique = (label: string) =>
      `runs-${label}-${Date.now().toString(36)}-${counter++}`

    const start = (service: PikkuWorkflowService, workflow: string) =>
      service.createRun(workflow, { order: 'synthetic-3' }, false, 'hash', wire)

    const finished = async (
      service: PikkuWorkflowService,
      workflow: string,
      status: 'completed' | 'failed'
    ) => {
      const runId = await start(service, workflow)
      if (status === 'failed') {
        const step = await service.insertStepState(
          runId,
          'charge',
          'chargeCard',
          {}
        )
        await service.setStepError(step.stepId, new Error('card declined'))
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

    const everyPage = async (
      runService: WorkflowRunService,
      options: Parameters<WorkflowRunService['listRunPage']>[0]
    ) => {
      const rows: Array<
        Awaited<ReturnType<WorkflowRunService['listRunPage']>>['rows'][number]
      > = []
      let cursor: string | undefined
      let pages = 0
      do {
        const page = await runService.listRunPage({ ...options, cursor })
        if (pages > 0) {
          assert.equal(
            page.totalCount,
            undefined,
            'a total only on the first page'
          )
        }
        rows.push(...page.rows)
        cursor = page.nextCursor ?? undefined
        pages++
        assert.ok(pages < 50, 'paging ends')
      } while (cursor)
      return { rows, pages }
    }

    test('pages through every run, newest first, without repeats', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('all')
      const ids: string[] = []
      for (let i = 0; i < 7; i++) {
        const runId = await finished(workflowService, workflow, 'completed')
        await backdate(runId, new Date(Date.now() - (i + 1) * HOUR))
        ids.push(runId)
      }
      await start(workflowService, unique('other'))

      const first = await runService.listRunPage({
        workflowName: workflow,
        limit: 3,
      })
      assert.equal(first.rows.length, 3)
      assert.ok(first.nextCursor)
      if (first.totalCount !== undefined) assert.equal(first.totalCount, 7)

      const { rows, pages } = await everyPage(runService, {
        workflowName: workflow,
        limit: 3,
      })
      assert.equal(pages, 3)
      assert.deepEqual(
        rows.map((row) => row.id),
        ids
      )

      const ascending = await everyPage(runService, {
        workflowName: workflow,
        limit: 2,
        sort: { column: 'createdAt', direction: 'asc' },
      })
      assert.deepEqual(
        ascending.rows.map((row) => row.id),
        [...ids].reverse()
      )
    })

    test('runs started in the same instant still page once each', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('ties')
      const ids = new Set<string>()
      for (let i = 0; i < 5; i++)
        ids.add(await start(workflowService, workflow))
      const { rows } = await everyPage(runService, {
        workflowName: workflow,
        limit: 2,
      })
      assert.equal(rows.length, 5)
      assert.deepEqual(new Set(rows.map((row) => row.id)), ids)
    })

    test('rows say where a run stopped and why', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('rows')
      const failed = await finished(workflowService, workflow, 'failed')
      const running = await start(workflowService, workflow)
      const step = await workflowService.insertStepState(
        running,
        'reserve',
        'reserveStock',
        {}
      )
      await workflowService.setStepResult(step.stepId, { ok: true })
      await workflowService.insertStepState(running, 'ship', 'shipOrder', {})
      const completed = await finished(workflowService, workflow, 'completed')

      const { rows } = await runService.listRunPage({ workflowName: workflow })
      const byId = new Map(rows.map((row) => [row.id, row]))
      assert.equal(byId.get(failed)?.status, 'failed')
      assert.equal(byId.get(failed)?.stoppedAt, 'charge')
      assert.equal(byId.get(failed)?.error, 'card declined')
      assert.equal(byId.get(running)?.stoppedAt, 'ship')
      assert.equal(byId.get(running)?.error, null)
      assert.equal(byId.get(completed)?.stoppedAt, null)
      for (const row of rows) {
        assert.ok(row.durationMs >= 0)
        assert.ok(!Number.isNaN(Date.parse(row.createdAt)))
        assert.ok(!Number.isNaN(Date.parse(row.updatedAt)))
      }
    })

    test('filters by status, by start and by run id', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('filter')
      const failed = await finished(workflowService, workflow, 'failed')
      const completed = await finished(workflowService, workflow, 'completed')
      const old = await finished(workflowService, workflow, 'completed')
      await backdate(old, new Date(Date.now() - 10 * DAY))

      const onlyFailed = await everyPage(runService, {
        workflowName: workflow,
        statuses: ['failed'],
      })
      assert.deepEqual(
        onlyFailed.rows.map((row) => row.id),
        [failed]
      )

      const both = await everyPage(runService, {
        workflowName: workflow,
        statuses: ['failed', 'completed'],
        limit: 1,
      })
      assert.equal(both.rows.length, 3)

      const recent = await everyPage(runService, {
        workflowName: workflow,
        since: new Date(Date.now() - DAY),
      })
      assert.deepEqual(
        new Set(recent.rows.map((row) => row.id)),
        new Set([failed, completed])
      )

      const before = await everyPage(runService, {
        workflowName: workflow,
        until: new Date(Date.now() - DAY),
      })
      assert.deepEqual(
        before.rows.map((row) => row.id),
        [old]
      )

      const one = await runService.listRunPage({
        workflowName: workflow,
        runId: completed,
      })
      assert.deepEqual(
        one.rows.map((row) => row.id),
        [completed]
      )
      const elsewhere = await runService.listRunPage({
        workflowName: unique('none'),
        runId: completed,
      })
      assert.deepEqual(elsewhere.rows, [])
    })

    test('an empty status list selects no runs', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('no-status')
      await finished(workflowService, workflow, 'completed')
      const page = await runService.listRunPage({
        workflowName: workflow,
        statuses: [],
      })
      assert.deepEqual(page.rows, [])
      assert.equal(page.nextCursor, null)
      if (page.totalCount !== undefined) assert.equal(page.totalCount, 0)
    })

    test('a status given twice still lists each run once', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('twice')
      const failed = await finished(workflowService, workflow, 'failed')
      const page = await runService.listRunPage({
        workflowName: workflow,
        statuses: ['failed', 'failed'],
        limit: 2,
      })
      assert.deepEqual(
        page.rows.map((row) => row.id),
        [failed]
      )
      if (page.totalCount !== undefined) assert.equal(page.totalCount, 1)
    })

    test('pages through runs whose ids are not Latin-1', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('unicode')
      const ids = [`${workflow}-订单-1`, `${workflow}-订单-2`]
      for (const runId of ids) {
        await workflowService.createRun(workflow, {}, false, 'hash', wire, {
          runId,
        })
      }
      const { rows } = await everyPage(runService, {
        workflowName: workflow,
        limit: 1,
      })
      assert.deepEqual(new Set(rows.map((row) => row.id)), new Set(ids))
    })

    test('sorts by updatedAt, status and duration across pages', async () => {
      const { workflowService, runService, backdate } = await factory()
      const workflow = unique('sorts')
      const now = Date.now()
      for (let i = 0; i < 6; i++) {
        const runId = await finished(
          workflowService,
          workflow,
          i % 2 ? 'failed' : 'completed'
        )
        // Durations 1..6 minutes, updates in a different order from starts.
        const updated = now - (6 - i) * 7 * 60_000
        await backdate(
          runId,
          new Date(updated - (i + 1) * 60_000),
          new Date(updated)
        )
      }
      await start(workflowService, workflow)

      const byUpdated = await everyPage(runService, {
        workflowName: workflow,
        limit: 2,
        sort: { column: 'updatedAt', direction: 'desc' },
      })
      assert.equal(byUpdated.rows.length, 7)
      const updates = byUpdated.rows.map((row) => Date.parse(row.updatedAt))
      assert.deepEqual(
        updates,
        [...updates].sort((a, b) => b - a)
      )

      const byStatus = await everyPage(runService, {
        workflowName: workflow,
        limit: 2,
        sort: { column: 'status', direction: 'asc' },
      })
      const statuses = byStatus.rows.map((row) => row.status)
      assert.deepEqual(statuses, [...statuses].sort())
      assert.equal(new Set(byStatus.rows.map((row) => row.id)).size, 7)

      const byDuration = await everyPage(runService, {
        workflowName: workflow,
        limit: 2,
        sort: { column: 'duration', direction: 'asc' },
        statuses: ['completed', 'failed'],
      })
      const durations = byDuration.rows.map((row) => row.durationMs)
      assert.equal(durations.length, 6)
      assert.deepEqual(
        durations,
        [...durations].sort((a, b) => a - b)
      )
    })

    test('refuses a cursor from another sort', async () => {
      const { workflowService, runService } = await factory()
      const workflow = unique('cursor')
      for (let i = 0; i < 3; i++) await start(workflowService, workflow)
      const page = await runService.listRunPage({
        workflowName: workflow,
        limit: 1,
      })
      assert.ok(page.nextCursor)
      await assert.rejects(
        runService.listRunPage({
          workflowName: workflow,
          cursor: page.nextCursor,
          sort: { column: 'updatedAt' },
        }),
        /cursor/
      )
      await assert.rejects(
        runService.listRunPage({
          workflowName: workflow,
          cursor: 'not-a-cursor',
        }),
        /cursor/
      )
      const encode = (cursor: unknown) =>
        btoa(JSON.stringify(cursor))
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '')
      const refused = (sort: WorkflowRunPageOptions['sort'], cursor: unknown) =>
        assert.rejects(
          runService.listRunPage({
            workflowName: workflow,
            cursor: encode(cursor),
            sort,
          }),
          (error: unknown) =>
            error instanceof BadRequestError && /cursor/.test(error.message),
          JSON.stringify(cursor)
        )
      // The right sort, but no run id at the end.
      await refused(undefined, ['createdAt', 'desc', [0]])

      // A cursor the store did hand out, with one sort value swapped for one
      // it never does: refused, not read as an empty page or left to the
      // database to reject.
      for (const [column, position, values] of [
        [
          'createdAt',
          0,
          [
            'not-a-date',
            '2026-99-99garbage',
            '2026-02-30T00:00:00',
            '2026-03-01T00:00:00+99:99',
            '0000-01-01T00:00:00',
            true,
            null,
          ],
        ],
        ['updatedAt', 0, ['not-a-date', '2026-03-01']],
        ['status', 0, ['zzzz', 7, null]],
        ['status', 1, ['not-a-date']],
        ['duration', 0, ['not-an-interval', '00:00:01']],
      ] as const) {
        const sort = { column, direction: 'asc' } as const
        const { nextCursor } = await runService.listRunPage({
          workflowName: workflow,
          limit: 1,
          sort,
        })
        const [, , key] = JSON.parse(
          atob(nextCursor!.replace(/-/g, '+').replace(/_/g, '/'))
        ) as [string, string, unknown[]]
        // Unchanged, it is accepted.
        const next = await runService.listRunPage({
          workflowName: workflow,
          sort,
          cursor: encode([column, 'asc', key]),
        })
        assert.equal(next.rows.length, 2)
        for (const value of values) {
          const forged = key.map((part, i) => (i === position ? value : part))
          await refused(sort, [column, 'asc', forged])
        }
      }
    })
  })
}
