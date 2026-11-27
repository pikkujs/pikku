import type { Redis } from 'ioredis'
import { DRIVEN_RUN_STATUSES } from '@pikku/core/workflow'

/**
 * The sorted set of runs only a driver moves on, scored by when each was moved
 * to its status, which is never after its last write. The conditional run write
 * keeps it, in the same script as the status.
 */
export const drivenRunsKey = (keyPrefix: string): string =>
  `${keyPrefix}:driven-runs`

const indexedMarkerKey = (keyPrefix: string): string =>
  `${keyPrefix}:driven-runs-indexed`

/**
 * KEYS are the run hash and the index; ARGV the run id and the driven statuses.
 * Adds a run in one of them that has no entry, and drops any other. An entry
 * keeps its score, so a find never reorders the pages it is reading. Returns
 * when the run was last written, or -1 for a run that is not in the index.
 */
const SYNC_DRIVEN_RUN = `
local current = redis.call('HGET', KEYS[1], 'status')
for i = 2, #ARGV do
  if ARGV[i] == current then
    local updatedAt = redis.call('HGET', KEYS[1], 'updatedAt')
    redis.call('ZADD', KEYS[2], 'NX', updatedAt, ARGV[1])
    return tonumber(updatedAt)
  end
end
redis.call('ZREM', KEYS[2], ARGV[1])
return -1
`

const PAGE_OF_INDEX = `
return redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', ARGV[2], ARGV[3])
`

const INDEX_PAGE_SIZE = 100

const syncDrivenRun = async (
  redis: Redis,
  keyPrefix: string,
  runId: string
): Promise<number> =>
  Number(
    await redis.eval(
      SYNC_DRIVEN_RUN,
      2,
      `${keyPrefix}:run:${runId}`,
      drivenRunsKey(keyPrefix),
      runId,
      ...DRIVEN_RUN_STATUSES
    )
  )

/**
 * Index the runs stored without one, once per key prefix. Deleting the marker
 * key makes the next call do it again.
 */
const indexStoredRuns = async (
  redis: Redis,
  keyPrefix: string
): Promise<void> => {
  if (await redis.exists(indexedMarkerKey(keyPrefix))) return
  const runKeyStart = `${keyPrefix}:run:`
  let cursor = '0'
  do {
    const [next, keys] = await redis.scan(
      cursor,
      'MATCH',
      `${runKeyStart}*`,
      'COUNT',
      100
    )
    cursor = next
    for (const key of keys) {
      await syncDrivenRun(redis, keyPrefix, key.slice(runKeyStart.length))
    }
  } while (cursor !== '0')
  await redis.set(indexedMarkerKey(keyPrefix), '1')
}

/**
 * A page of the driven runs last written before `before`, in the order of the
 * index. `offset` counts those runs only, so the index is read from its start.
 */
export const findDrivenRunIds = async (
  redis: Redis,
  keyPrefix: string,
  before: Date,
  limit: number,
  offset: number
): Promise<string[]> => {
  await indexStoredRuns(redis, keyPrefix)
  const found: string[] = []
  let position = 0
  let skipped = 0
  while (found.length < limit) {
    const page = (await redis.eval(
      PAGE_OF_INDEX,
      1,
      drivenRunsKey(keyPrefix),
      `(${before.getTime()}`,
      position.toString(),
      INDEX_PAGE_SIZE.toString()
    )) as string[]
    for (const runId of page) {
      // An entry whose run is gone, or has moved on, is dropped as it is met.
      const updatedAt = await syncDrivenRun(redis, keyPrefix, runId)
      if (updatedAt === -1) continue
      position++
      if (updatedAt >= before.getTime()) continue
      if (skipped < offset) skipped++
      else if (found.push(runId) === limit) break
    }
    if (page.length < INDEX_PAGE_SIZE) break
  }
  return found
}
