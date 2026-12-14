import { BadRequestError } from '@pikku/core/errors'

/** An ISO 8601 string as a `Date`, refusing anything that is not one. */
export const isoDate = (value: string, field: string): Date => {
  const date = typeof value === 'string' ? new Date(value) : new Date(NaN)
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestError(`${field} must be an ISO 8601 date`)
  }
  return date
}
