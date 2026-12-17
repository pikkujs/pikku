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
  workflow: string
  storedBytes?: number
}

const DELETE_BATCH = 1000

/** The JSON length of a stored value: what the storage counters measure. */
export const jsonBytes = (value: unknown): number =>
  value == null ? 0 : payloadBytes(JSON.stringify(value))

/**
 * Per-workflow, per-day storage counters, and the running byte total each run
 * keeps in `storedBytes`, so a delete knows what to take off without reading
 * the payloads it deletes.
 */
export class MongoDBWorkflowStorage {
  private storage: Collection<StorageDoc>
  private runs: Collection<RunBytesDoc>
  private steps: Collection<{ _id: string; workflowRunId: string }>
  private stepHistory: Collection<{ _id: string; workflowStepId: string }>

  constructor(db: Db) {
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
   * Delete the runs `filter` matches, with their steps and history, and
   * uncount them. Each run is claimed by a delete that repeats `filter`, so a
   * run whose status changed since it was selected (cancel starting
   * compensation) is left whole, and only the call that removed a run takes
   * its bytes off the counters. Its steps follow the claim.
   */
  async deleteRuns(filter: Record<string, unknown>): Promise<number> {
    let deleted = 0
    for (;;) {
      const batch = await this.runs
        .find(filter, { projection: { _id: 1 } })
        .limit(DELETE_BATCH)
        .toArray()
      if (batch.length === 0) return deleted
      const totals = new Map<string, { bytes: number; runs: number }>()
      for (const { _id } of batch) {
        const run = await this.runs.findOneAndDelete(
          { $and: [filter, { _id }] } as any,
          { projection: { workflow: 1, storedBytes: 1 } }
        )
        if (!run) continue
        const stepIds = (
          await this.steps
            .find({ workflowRunId: _id }, { projection: { _id: 1 } })
            .toArray()
        ).map((step) => step._id)
        if (stepIds.length > 0) {
          await this.stepHistory.deleteMany({
            workflowStepId: { $in: stepIds },
          })
          await this.steps.deleteMany({ workflowRunId: _id })
        }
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
          update: { $set: { storedBytes: bytes } },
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
