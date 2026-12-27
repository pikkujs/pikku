/**
 * Boots the generated app, runs its trigger sources and messaging, and prints
 * what the trigger source store was told, as JSON on the last line.
 */
import { createConfig, createSingletonServices } from './services.js'
import { InMemoryTriggerSourceStore } from '@pikku/core/services'
import '../.pikku/pikku-bootstrap.gen.js'

import { fetch } from '@pikku/core/http'
import { InMemoryTriggerService } from '@pikku/core/services/in-memory-trigger'
import { LocalMessagingService } from '@pikku/core/services/local-messaging'
import { invokers } from './triggers.js'
import { listenerAdapter } from './messaging.js'

const post = (body: unknown, signature?: string) =>
  fetch(
    new Request('http://localhost/slack', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(signature ? { 'x-signature': signature } : {}),
      },
      body: JSON.stringify(body),
    })
  )

const config = await createConfig()
const triggerSourceStore = new InMemoryTriggerSourceStore()
await createSingletonServices(config, { triggerSourceStore })

const triggers = new InMemoryTriggerService()
const messaging = new LocalMessagingService()
await triggers.start()
await messaging.start()

invokers.ticker!({ n: 1 })
await new Promise((resolve) => setTimeout(resolve, 50))

const statuses: Record<string, number> = {}
statuses.signed = (
  await post({ senderId: 'alice', text: 'hi' }, 'valid')
).status
statuses.unsigned = (await post({ senderId: 'mallory', text: 'hi' })).status
statuses.forged = (
  await post({ senderId: 'mallory', text: 'hi' }, 'forged')
).status
statuses.challenge = (
  await fetch(
    new Request(
      'http://localhost/slack?hub.mode=subscribe&hub.verify_token=test-token&hub.challenge=c',
      { headers: { 'x-signature': 'valid' } }
    )
  )
).status
// A bare GET is an uptime probe: refused, but never recorded.
statuses.probe = (await fetch(new Request('http://localhost/slack'))).status
await listenerAdapter.simulateMessage({ senderId: 'bob', text: 'hello' })

await triggers.stop()
await messaging.stop()

console.log(
  'REPORT ' +
    JSON.stringify({
      http: statuses,
      listeners: await triggerSourceStore.listListenerStatuses(),
      messaging: await triggerSourceStore.listMessagingStatuses(),
    })
)
process.exit(0)
