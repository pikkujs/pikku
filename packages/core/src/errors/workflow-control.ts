/**
 * Thrown to unwind a run that cannot continue on this tick. Not a failure:
 * the run resumes from its recorded step state.
 */
export class WorkflowAsyncException extends Error {
  constructor(
    public readonly runId: string,
    public readonly stepName: string
  ) {
    super(`Workflow paused at step: ${stepName}`)
    this.name = 'WorkflowAsyncException'
  }
}

/**
 * Thrown to stop a run that is now waiting to be resumed — a `suspend`, an approval gate. Not a failure.
 */
export class WorkflowSuspendedException extends Error {
  constructor(
    public readonly runId: string,
    public readonly reason: string,
    public readonly code?: string
  ) {
    super(reason || 'Workflow suspended')
    this.name = 'WorkflowSuspendedException'
  }
}
