import assert from 'node:assert/strict'
import { createEventHubDistributor } from '@pikku/core/internal/event-hub'

export async function verifyEventHubIsolation() {
  const subscriptions = createEventHubDistributor({
    topics: () => ['orders/${string}'],
  })
  const rooms = subscriptions.createLocalHub()
  assert.equal('registry' in rooms, false)
  await rooms.publish('sheet/123', 'membership')
  await assert.rejects(
    subscriptions.publisher().publish('sheet/123', 'application'),
    /not a declared event hub topic/
  )
}
