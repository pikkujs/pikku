import { PikkuError, addError } from '@pikku/core/errors'

export class ProjectNotFound extends PikkuError {}
addError(ProjectNotFound, { status: 404, message: 'No such project' })

/** Declared by getProject, never thrown by it. */
export class ProjectLocked extends PikkuError {}
addError(ProjectLocked, { status: 423, message: 'The project is locked' })

/** Built by a factory passed to a helper, as with Kysely's executeTakeFirstOrThrow. */
export class ProjectGone extends PikkuError {}
addError(ProjectGone, { status: 410, message: 'The project is gone' })
