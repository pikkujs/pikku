import type { RunContext } from './workflow-run-engine.types.js'

/**
 * The per-run state every execution in one process shares: step numbering, the
 * replay snapshot and whether the run is inline. A context lives while an
 * execution or an inline registration holds it.
 */
export class RunContexts {
  private readonly contexts = new Map<string, RunContext>()

  get size(): number {
    return this.contexts.size
  }

  get(runId: string): RunContext | undefined {
    return this.contexts.get(runId)
  }

  contextFor(runId: string): RunContext {
    let context = this.contexts.get(runId)
    if (!context) {
      context = { activeExecutions: 0, ordinals: new Map() }
      this.contexts.set(runId, context)
    }
    return context
  }

  release(runId: string): void {
    const context = this.contexts.get(runId)
    if (!context) return
    if (context.activeExecutions > 0) return
    this.contexts.delete(runId)
  }

  enter(runId: string): RunContext {
    const context = this.contextFor(runId)
    context.activeExecutions++
    return context
  }

  exit(runId: string): void {
    const context = this.contexts.get(runId)
    if (!context) return
    if (context.activeExecutions > 0) {
      context.activeExecutions--
    }
    if (context.activeExecutions === 0) {
      context.replay = undefined
      context.ordinals = new Map()
      context.lastStep = undefined
    }
    this.release(runId)
  }
}
