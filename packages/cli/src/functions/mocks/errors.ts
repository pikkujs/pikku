import { UnauthorizedError, ForbiddenError } from '@pikku/core/errors'
import { pikkuState } from '@pikku/core/state'

/** The slice of a function's meta this reads: `throws` is what the inspector found in its body. */
export interface ErrorSourceMeta {
  sessionless?: boolean
  auth?: boolean
  permissions?: unknown[]
  errors?: string[]
  throws?: { name: string; status?: number; message?: string }[]
}

export interface FunctionError {
  name: string
  status?: number
  message?: string
  from: 'declared' | 'body' | 'session' | 'permissions'
}

const registered = (name: string) => {
  for (const [ErrorClass, details] of pikkuState(null, 'misc', 'errors'))
    if (ErrorClass.name === name) return details
  return undefined
}

/**
 * Every error a function can answer with, one entry per class: those it
 * declares in `errors`, those its own body constructs, 401 when it needs a
 * session, 403 when it has permissions. Calls it makes are not followed, nor
 * are middleware, which declare no errors of their own.
 */
export const errorsOfFunction = (meta: ErrorSourceMeta): FunctionError[] => {
  const out = new Map<string, FunctionError>()
  const add = (entry: FunctionError) => {
    const known = registered(entry.name)
    out.set(entry.name, {
      ...entry,
      status: entry.status ?? known?.status,
      message: entry.message ?? known?.message,
    })
  }
  for (const name of meta.errors ?? []) add({ name, from: 'declared' })
  for (const thrown of meta.throws ?? []) add({ ...thrown, from: 'body' })
  if (meta.sessionless === false || meta.auth === true)
    add({ name: UnauthorizedError.name, from: 'session' })
  if (meta.permissions?.length)
    add({ name: ForbiddenError.name, from: 'permissions' })
  return [...out.values()]
}
