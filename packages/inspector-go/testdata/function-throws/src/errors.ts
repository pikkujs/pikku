export class PikkuError extends Error {}

export class ProjectNotFound extends PikkuError {}
addError(ProjectNotFound, { status: 404, message: 'No such project' })

export class PlainProblem extends Error {}

declare function addError(error: unknown, details: { status: number; message: string }): void
