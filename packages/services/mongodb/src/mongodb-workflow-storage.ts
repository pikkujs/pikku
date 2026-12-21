import type { Collection, Db } from 'mongodb'
import {
  STORAGE_BASELINE_DAY,
  payloadBytes,
  storageDay,
  type WorkflowStorageBucket,
} from '@pikku/core/workflow'

interface StorageDoc {
  _id: string
  workflow: string
  day: string
  bytes: number
  runs: number
  bytesWritten: number
}

interface RunBytesDoc {
  _id: string
  incarnation?: string
  workflow: string
  storedBytes?: number
  /** Set when a delete claims the run: from then on it is going away and no read shows it. */
  deletingAt?: Date
  /** The token of the cleanup that owns the claim. */
  deletingBy?: string
}

const DELETE_BATCH = 1000

/** How long a cleanup's claim on a run holds before another call may take it over. */
export const CLAIM_LEASE_MS = 5 * 60 * 1000

/** The JSON length of a stored value: what the storage counters measure. */
export const jsonBytes = (value: unknown): number => {
  if (value == null) return 0
  try {
    return payloadBytes(JSON.stringify(value))
  } catch {
    // A value BSON stores but JSON cannot spell (a `BigInt`, a cycle) is
    // counted as nothing: the counters are approximate and must not fail the
    // write they measure.
    return 0
  }
}

/** Runs that are not being deleted: what every read shows. */
export const LIVE_RUNS = { deletingAt: { $exists: false } } as const

/**
 * Per-workflow, per-day storage counters, and the running byte total each run
 * keeps in `storedBytes`, so a delete knows what to take off without reading
 * the payloads it deletes.
 */
export class MongoDBWorkflowStorage {
  private storage: Collection<StorageDoc>
  private runs: Collection<RunBytesDoc>
  private steps: Collection<{
    _id: string
    workflowRunId: string
    incarnation?: string
  }>
  private stepHistory: Collection<{ _id: string; workflowStepId: string }>
  private claimLeaseMs: number

  constructor(db: Db, options: { claimLeaseMs?: number } = {}) {
    this.claimLeaseMs = options.claimLeaseMs ?? CLAIM_LEASE_MS
    this.storage = db.collection<StorageDoc>('workflow_storage')
    this.runs = db.collection<RunBytesDoc>('workflow_runs')
    this.steps = db.collection('workflow_step')
    this.stepHistory = db.collection('workflow_step_history')
  }

  async add(
    workflow: string,
    delta: { bytes: number; runs?: number; written?: number }
  ): Promise<void> {
    const day = storageDay()
    await this.storage.updateOne(
      { _id: `${workflow}\u0000${day}` },
      {
        $setOnInsert: { workflow, day },
        $inc: {
          bytes: delta.bytes,
          runs: delta.runs ?? 0,
          bytesWritten: delta.written ?? 0,
        },
      },
      { upsert: true }
    )
  }

  /** Count bytes written to a run that already exists. */
  async addToRun(runId: string, bytes: number): Promise<void> {
    if (bytes === 0) return
    const run = await this.runs.findOneAndUpdate(
      { _id: runId },
      { $inc: { storedBytes: bytes } },
      { projection: { workflow: 1 } }
    )
    if (run) await this.add(run.workflow, { bytes, written: bytes })
  }

  async addToStep(stepId: string, bytes: number): Promise<void> {
    if (bytes === 0) return
    const step = await this.steps.findOne(
      { _id: stepId },
      { projection: { workflowRunId: 1 } }
    )
    if (step) await this.addToRun(step.workflowRunId, bytes)
  }

  async buckets(): Promise<WorkflowStorageBucket[]> {
    const docs = await this.storage.find({}).toArray()
    return docs.map(({ workflow, day, bytes, runs, bytesWritten }) => ({
      workflow,
      day,
      bytes,
      runs,
      bytesWritten,
    }))
  }

  /**
   * Delete the runs `eligible` matches, with their steps and history, and
   * uncount them.
   *
   * A run is claimed by an update that repeats `eligible` and stamps
   * `deletingAt` and this call's `deletingBy` token, so a run whose status
   * changed since it was selected (cancel starting compensation) is not
   * claimed, and a status or state write that arrives after the claim is
   * refused (`LIVE_RUNS`). The claimed run keeps its id until the very end:
   * its steps and history go first and the run document last, so the id cannot
   * be reused while the old state is still being removed.
   *
   * A claim is the claimer's alone: another call takes a run over only once
   * its `deletingAt` is older than the lease, which finishes a cleanup that
   * died half-way (claimed runs within `scope`, whatever their status). The
   * owner renews `deletingAt` before every batch of child deletes and the final
   * delete of the run document requires its token, so a cleaner that lost its
   * claim stops instead of deleting the state of a run that has reused the id.
   * Only the call whose delete removes the run document takes its bytes off
   * the counters.
   */
  async deleteRuns(
    eligible: Record<string, unknown>,
    scope: Record<string, unknown> = eligible
  ): Promise<number> {
    const token = crypto.randomUUID()
    // Judged on the server's clock (`$$NOW`), so application servers whose
    // clocks differ cannot shorten each other's lease.
    const lapsed = {
      deletingAt: { $type: 'date' },
      $expr: {
        $lt: ['$deletingAt', { $subtract: ['$$NOW', this.claimLeaseMs] }],
      },
    }
    const claimable = () => ({
      $or: [{ $and: [eligible, LIVE_RUNS] }, { $and: [scope, lapsed] }],
    })
    let deleted = 0
    for (;;) {
      const batch = await this.runs
        .find(claimable() as any, { projection: { _id: 1 } })
        .limit(DELETE_BATCH)
        .toArray()
      if (batch.length === 0) return deleted
      const totals = new Map<string, { bytes: number; runs: number }>()
      for (const { _id } of batch) {
        const claim = await this.runs.findOneAndUpdate(
          { $and: [{ _id }, claimable()] } as any,
          [{ $set: { deletingAt: '$$NOW', deletingBy: token } }],
          {
            projection: { incarnation: 1, deletingAt: 1 },
            returnDocument: 'after',
          }
        )
        if (!claim) continue
        if (!(await this.deleteChildren(_id, token, claim))) {
          continue
        }
        const run = await this.runs.findOneAndDelete(
          { _id, deletingBy: token } as any,
          { projection: { workflow: 1, storedBytes: 1 } }
        )
        if (!run) continue
        deleted++
        const total = totals.get(run.workflow) ?? { bytes: 0, runs: 0 }
        total.bytes += run.storedBytes ?? 0
        total.runs++
        totals.set(run.workflow, total)
      }
      for (const [workflow, total] of totals) {
        await this.add(workflow, { bytes: -total.bytes, runs: -total.runs })
      }
      if (batch.length < DELETE_BATCH) return deleted
    }
  }

  /**
   * The steps and history of this run instance, until a pass finds none left.
   * Each pass first renews the claim under `token`; `false` means the claim
   * was lost and nothing more may be deleted. Steps are matched on the
   * run's `incarnation`, so a cleaner that stalled past its lease and resumes
   * after the id was reused finds none of the new run's steps.
   *
   * Steps with no incarnation are taken too: they were written by a version
   * that did not stamp one (a run from before, or an older worker during a
   * rolling upgrade), and left behind they would outlive their run and show up
   * under a reused id. Only those created up to half a lease after the claim,
   * though. Another call can free the id no sooner than a whole lease after it,
   * so a reused id's steps are all later, with the other half to spare for a
   * worker whose clock is off.
   */
  private async deleteChildren(
    runId: string,
    token: string,
    claim: { incarnation?: string; deletingAt?: Date }
  ): Promise<boolean> {
    const { incarnation } = claim
    const untagged = {
      incarnation: { $exists: false },
      createdAt: {
        $lt: new Date(claim.deletingAt!.getTime() + this.claimLeaseMs / 2),
      },
    }
    const instance = incarnation
      ? { $or: [{ incarnation }, untagged] }
      : untagged
    for (;;) {
      const owned = await this.runs.updateOne(
        { _id: runId, deletingBy: token } as any,
        [{ $set: { deletingAt: '$$NOW' } }]
      )
      if (owned.matchedCount === 0) return false
      const stepIds = (
        await this.steps
          .find({ workflowRunId: runId, ...instance } as any, {
            projection: { _id: 1 },
          })
          .limit(DELETE_BATCH)
          .toArray()
      ).map((step) => step._id)
      if (stepIds.length === 0) return true
      await this.stepHistory.deleteMany({ workflowStepId: { $in: stepIds } })
      await this.steps.deleteMany({ _id: { $in: stepIds } } as any)
    }
  }

  /**
   * Measure every run of one workflow (or all), stamp each with its
   * `storedBytes`, and make the totals the baseline counters.
   */
  async recount(workflowName?: string): Promise<{ workflows: number }> {
    const runs = this.runs as unknown as Collection<any>
    const totals = new Map<string, { bytes: number; runs: number }>()
    const cursor = runs.find(workflowName ? { workflow: workflowName } : {}, {
      projection: { workflow: 1, input: 1, output: 1, error: 1 },
    })
    let stamps: any[] = []
    for await (const run of cursor) {
      let bytes =
        jsonBytes(run.input) + jsonBytes(run.output) + jsonBytes(run.error)
      const steps = await this.steps
        .find({ workflowRunId: run._id })
        .project<{
          _id: string
          data: unknown
          result: unknown
          error: unknown
        }>({ data: 1, result: 1, error: 1 })
        .toArray()
      for (const step of steps) {
        bytes +=
          jsonBytes(step.data) + jsonBytes(step.result) + jsonBytes(step.error)
      }
      if (steps.length > 0) {
        const history = await this.stepHistory
          .find({ workflowStepId: { $in: steps.map((step) => step._id) } })
          .project<{ result: unknown; error: unknown }>({ result: 1, error: 1 })
          .toArray()
        for (const entry of history) {
          bytes += jsonBytes(entry.result) + jsonBytes(entry.error)
        }
      }
      const total = totals.get(run.workflow) ?? { bytes: 0, runs: 0 }
      total.bytes += bytes
      total.runs++
      totals.set(run.workflow, total)
      stamps.push({
        updateOne: {
          filter: { _id: run._id },
          // A pipeline, so `durationMs` (the duration sort key) is also
          // backfilled on runs written before it was kept.
          update: [
            {
              $set: {
                storedBytes: bytes,
                durationMs: { $subtract: ['$updatedAt', '$createdAt'] },
              },
            },
          ],
        },
      })
      if (stamps.length >= DELETE_BATCH) {
        await runs.bulkWrite(stamps)
        stamps = []
      }
    }
    if (stamps.length > 0) await runs.bulkWrite(stamps)

    await this.storage.updateMany(
      workflowName ? { workflow: workflowName } : {},
      { $set: { bytes: 0, runs: 0 } }
    )
    for (const [workflow, total] of totals) {
      await this.storage.updateOne(
        { _id: `${workflow}\u0000${STORAGE_BASELINE_DAY}` },
        {
          $set: {
            workflow,
            day: STORAGE_BASELINE_DAY,
            bytes: total.bytes,
            runs: total.runs,
            bytesWritten: 0,
          },
        },
        { upsert: true }
      )
    }
    return { workflows: totals.size }
  }
}
