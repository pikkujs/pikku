import { BadRequestError } from '@pikku/core/errors'

const ISO =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2}))?$/

/**
 * An ISO 8601 string as a `Date`, refusing anything that is not one, `2026-02-30` included.
 * A time needs `Z` or an offset: without one JavaScript reads it in the host's zone, so the
 * same cutoff would mean different instants on different servers. A bare date is UTC midnight.
 */
export const isoDate = (value: string, field: string): Date => {
  const invalid = () => new BadRequestError(`${field} must be an ISO 8601 date`)
  const match = typeof value === 'string' ? ISO.exec(value.trim()) : null
  if (!match) throw invalid()
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = match
  const calendar = new Date(Date.UTC(+year!, +month! - 1, +day!))
  if (
    calendar.getUTCFullYear() !== +year! ||
    calendar.getUTCMonth() !== +month! - 1 ||
    calendar.getUTCDate() !== +day! ||
    +hour > 23 ||
    +minute > 59 ||
    +second > 59
  ) {
    throw invalid()
  }
  const date = new Date(value.trim().replace(' ', 'T'))
  if (Number.isNaN(date.getTime())) throw invalid()
  return date
}
