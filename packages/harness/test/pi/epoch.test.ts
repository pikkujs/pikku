import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { harnessEpoch } from '../../src/pi/epoch.js'
import { removeThrowaways, throwawayRepo } from '../engine/test-support.js'

after(removeThrowaways)

describe('harnessEpoch', () => {
  test('is kept for a worktree and differs in another', async () => {
    const repo = await throwawayRepo({ 'a.txt': 'a' })
    const first = await harnessEpoch(repo)
    assert.equal(await harnessEpoch(repo), first)
    assert.notEqual(
      await harnessEpoch(await throwawayRepo({ 'a.txt': 'a' })),
      first
    )
  })
})
