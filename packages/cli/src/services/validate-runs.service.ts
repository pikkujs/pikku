import { randomUUID } from 'node:crypto'
import {
  ValidateRun,
  type ValidateOptions,
  type ValidateReport,
} from '../functions/validate/validate-registry.js'

/**
 * Holds each validation between the steps of its workflow. A step's result has
 * to be plain data, and a run holds the checks themselves and the project they
 * share.
 */
export class ValidateRuns {
  private runs = new Map<string, ValidateRun>()

  async start(root: string, options: ValidateOptions) {
    const run = await ValidateRun.start(root, options)
    const runId = randomUUID()
    this.runs.set(runId, run)
    return {
      runId,
      checks: run.plan.map(({ check, target }, index) => ({
        index,
        name: `${check.id} (${target.label})`,
      })),
    }
  }

  run(runId: string, index: number): Promise<void> {
    return this.get(runId).run(index)
  }

  finish(runId: string): ValidateReport {
    const report = this.get(runId).report()
    this.runs.delete(runId)
    return report
  }

  private get(runId: string): ValidateRun {
    const run = this.runs.get(runId)
    if (!run) throw new Error(`No validation is under way as ${runId}`)
    return run
  }
}
