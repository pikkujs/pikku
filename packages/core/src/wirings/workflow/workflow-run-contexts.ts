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

  /** Every key allocated in this pass also reserves that spelling as a literal name. */
  nextStepKey(runId: string, name: string): string {
    const context = this.contextFor(runId)
    const { ordinals } = context
    let ordinal = ordinals.get(name) ?? 1
    let key = name
    while (ordinals.has(key)) {
      key = `${name}#${ordinal++}`
    }
    if (key !== name) ordinals.set(name, ordinal)
    ordinals.set(key, 1)
    context.lastStep = key
    return key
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
