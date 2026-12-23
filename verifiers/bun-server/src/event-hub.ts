import assert from 'node:assert/strict'
import { createEventHubDistributor } from '@pikku/core/internal/event-hub'

export async function verifyEventHubNamespaces() {
  const app = createEventHubDistributor({ topics: () => ['${string}'] })
  const forwarded: string[] = []
  app.registry().add(
    {
      name: 'shared',
      forward(message) {
        forwarded.push(message.topic)
      },
    },
    { topics: ['${string}'], internalTopics: ['rooms/${string}'] }
  )
  const topic = 'rooms/echo'
  await app.publisher().publish(topic, 'application')
  await app.internal.publish(topic, 'membership')
  assert.deepEqual(forwarded, ['app/rooms/echo', 'internal/rooms/echo'])
}
