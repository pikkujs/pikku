import type { PikkuCheck } from './check.types.js'

/**
 * Declares something that has to make sense about a whole project, for
 * `pikku validate` to run. What one file can answer is a lint rule instead.
 *
 * Export it from a `*.check.ts` file; `pikku all` finds it. It is given what
 * was generated about the project, not the app's services, and only reports.
 *
 * @example snippet: check
 */
export const pikkuCheck = (check: PikkuCheck): PikkuCheck => check
