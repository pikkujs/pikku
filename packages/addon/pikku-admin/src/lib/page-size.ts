import { BadRequestError } from '@pikku/core/errors'

const DEFAULT_PAGE = 50
const MAX_PAGE = 200

/** The whole number asked for, or `max` when it is more. */
export const wholeNumber = (value: number, field: string, max: number) => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new BadRequestError(`${field} must be a whole number above 0`)
  }
  return Math.min(value, max)
}

export const pageSize = (limit = DEFAULT_PAGE, max = MAX_PAGE) =>
  wholeNumber(limit, 'limit', max)
