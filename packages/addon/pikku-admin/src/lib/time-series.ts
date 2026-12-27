import { BadRequestError } from '@pikku/core/errors'

const DEFAULT_PAGE = 50
const MAX_PAGE = 200
const DEFAULT_POINTS = 24
const MAX_POINTS = 500

const wholeNumber = (value: number, field: string, max: number) => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new BadRequestError(`${field} must be a whole number above 0`)
  }
  return Math.min(value, max)
}

export const pageSize = (limit = DEFAULT_PAGE) =>
  wholeNumber(limit, 'limit', MAX_PAGE)

/** Core checks these for a declared series; a raw provider trusts its caller. */
export const readWindow = ({ from, to }: { from: number; to: number }) => {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from >= to) {
    throw new BadRequestError(
      'from and to must be whole epoch milliseconds, from before to'
    )
  }
  return { from, to }
}

/** A window width giving about that many points, never narrower than 1 ms. */
export const alignedInterval = (
  from: number,
  to: number,
  points = DEFAULT_POINTS
) => Math.ceil((to - from) / wholeNumber(points, 'points', MAX_POINTS))
