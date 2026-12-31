import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InMemoryRateLimitService } from '@pikku/core/services'

import { getRateLimitRefusals } from '../../src/functions/get-rate-limit-refusals.function.js'

const SINCE = Date.now() - 60 * 60_000

type Answer = Exclude<
  Awaited<ReturnType<typeof getRateLimitRefusals.func>>,
  void
>

const read = async (rateLimitService: unknown) =>
  (await getRateLimitRefusals.func(
    { rateLimitService } as never,
    { since: SINCE },
    {} as never
  )) as Answer

test('refused calls are totalled per route', async () => {
  const limiter = new InMemoryRateLimitService()
  for (let i = 0; i < 3; i++)
    await limiter.hit('caller', 1, 60_000, 'http:post:/contact')
  const { kept, since, refusals } = await read(limiter)
  assert.equal(kept, true)
  assert.equal(since, limiter.refusalsSince)
  assert.deepEqual(
    refusals.map(({ scope, count }) => [scope, count]),
    [['http:post:/contact', 2]]
  )
})

test('an app whose store keeps no totals says so, rather than none', async () => {
  const none = { kept: false, since: SINCE, refusals: [] }
  assert.deepEqual(await read(undefined), none)
  assert.deepEqual(await read({ hit: async () => ({}) }), none)
})

test('a store that outlives its process answers for the whole stretch', async () => {
  const { since } = await read({ refusals: async () => [] })
  assert.equal(since, SINCE)
})
