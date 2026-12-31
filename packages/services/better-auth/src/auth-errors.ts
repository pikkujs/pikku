import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  TooManyRequestsError,
  UnprocessableContentError,
} from '@pikku/core/errors'

/**
 * Runs a better-auth server API call and turns its `APIError` into the matching
 * Pikku error, so a refusal from the plugin (a name too long, an expiry out of
 * range, a slug taken) reaches the caller as a 4xx with its message instead of a
 * 500. Anything that is not an `APIError` passes through unchanged.
 */
export const callAuthApi = async <T>(call: () => Promise<T>): Promise<T> => {
  try {
    return await call()
  } catch (error: any) {
    const status: number | undefined =
      typeof error?.statusCode === 'number'
        ? error.statusCode
        : typeof error?.status === 'number'
          ? error.status
          : undefined
    if (error?.name !== 'APIError' || status === undefined) {
      throw error
    }
    const message: string =
      error.body?.message ?? error.body?.error_description ?? error.message
    if (status === 404) throw new NotFoundError(message)
    if (status === 401 || status === 403) throw new ForbiddenError(message)
    if (status === 409) throw new ConflictError(message)
    if (status === 422) throw new UnprocessableContentError(message)
    if (status === 429) throw new TooManyRequestsError(message)
    if (status >= 400 && status < 500) throw new BadRequestError(message)
    throw error
  }
}
