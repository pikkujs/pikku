import { BadRequestError } from '@pikku/core/errors'
import { wholeNumber } from './page-size.js'

const DEFAULT_POINTS = 24
const MAX_POINTS = 500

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
