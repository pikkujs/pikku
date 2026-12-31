import type { ClusterRelay } from '@pikku/core/services'
import assert from 'node:assert/strict'
import { createEventHubDistributor } from '@pikku/core/internal/event-hub'

export async function verifyEventHubIsolation() {
  const subscriptions = createEventHubDistributor({
    topics: () => ['orders/${string}'],
  })
  const rooms = subscriptions.createLocalHub()
  assert.equal('registry' in subscriptions, false)
  assert.equal('registry' in rooms, false)
  await rooms.publish('sheet/123', 'membership')
  await assert.rejects(
    subscriptions.publisher().publish('sheet/123', 'application'),
    /not a declared event hub topic/
  )

  const sent: string[] = []
  const relay: ClusterRelay = {
    async subscribe() {
      return () => {}
    },
    async publish(namespace, topic) {
      sent.push([namespace, topic].join(':'))
    },
    async stop() {},
  }
  await subscriptions.connectRelay(relay, 'subscriptions')
  await rooms.connectRelay(relay, 'rooms')
  await subscriptions.publisher().publish('orders/123', 'application')
  await rooms.publish('orders/123', 'membership')
  assert.deepEqual(sent, ['subscriptions:orders/123', 'rooms:orders/123'])
  await subscriptions.close()
}
