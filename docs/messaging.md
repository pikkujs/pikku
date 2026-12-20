# Messaging

Use direct sends for synchronous operations that require the provider result. Use declared messages for runtime routing. The application owns the message types and renderers. An administrator can change the destinations without changing the application.

## A declared message

```ts
import { z } from 'zod'
import { defineMessage } from '@pikku/core/messaging'

export const incidentDeclared = defineMessage({
  name: 'Incident declared',
  description: 'An HTTP operation needs attention.',
  schema: z.object({
    subject: z.string(),
    severity: z.enum(['warning', 'high', 'critical']),
    error: z.string(),
    url: z.string().url(),
  }),
  render: ({ subject, severity, error, url }) => ({
    title: 'Incident declared',
    text: subject,
    severity: severity === 'high' ? 'error' : severity,
    error,
    actions: [{ label: 'View incident', url }],
  }),
})
```

Use a disclosure-safe summary in `error`. Avoid raw exceptions, logs, personal data and signing links. Choose a URL that requires its own access check.

## Configure a scope

```ts
import { createMessaging, createEmailProvider, MessageRouter } from '@pikku/core/messaging'
import { KyselyMessagingStore } from '@pikku/kysely'

const router = new MessageRouter({
  scope: trustedPartitionId,
  store: new KyselyMessagingStore(db),
  authorize: checkCurrentGrant,
})
const messaging = createMessaging({
  messages: { incidentDeclared },
  enqueue: router.sender('incident-worker'),
}).add('email', createEmailProvider(emailService))

const catalog = messaging.catalog()
await router.configure(catalog, adminId, {
  connections: [{ id: 'mail', provider: 'email', credentialId: 'default' }],
  destinations: [{ id: 'ops', connection: 'mail', target: 'ops@example.org' }],
  routes: [{
    id: 'urgent',
    message: 'incidentDeclared',
    when: { field: 'severity', equals: 'critical' },
    destinations: ['ops'],
  }],
}, 0)
```

Apply `messagingSchema` before using the SQL store. Use an opaque, stable partition ID unique to the organization, project, stage and tenant. Select it from authenticated host context. Authorize the actor, operation, message, destination and credential binding. Keep a worker's sender private to trusted code. Use a user-bound sender for user actions. Direct provider access is privileged. It bypasses managed routing and should never be offered as a general-purpose agent tool.

The first configuration uses revision zero. Later edits must pass the revision from `router.configuration(adminId)`. One conditional write replaces the connections, destinations and routes together. Conditions compare a top-level validated field to a scalar with strict equality. Matching routes combine their destinations. Explicit destination overrides require a target grant. No matching destinations fails the send. Store credential references only. The default email provider uses the supplied transport. For multiple connections pass a second argument to `createEmailProvider` that resolves the transport from the trusted scope, connection ID and credential ID.

## Send and dispatch

```ts
const { deliveryId } = await messaging.send(incidentDeclared, {
  subject: 'checkout',
  severity: 'critical',
  error: 'HTTP server error',
  url: 'https://example.org/incidents/123',
}, { idempotencyKey: eventId })

for (const id of await router.due()) {
  await router.dispatch(catalog, id)
}
const receipt = await router.get(adminId, deliveryId)
```

Run dispatch independently of the caller. A scan returns up to 100 due deliveries. One dispatch claims one recipient. Multiple workers can share the same database. A stable key identifies one request for that actor and partition. Replay returns the original delivery ID. Using it for a different payload is rejected.

An incident sink can call `createIncidentMessageSink({ id, messaging, message, data })` from `@pikku/core/incidents`. Map the incident event to the declared payload in `data`. Register the sink with the existing incident event map. Its receipt references the accepted job. Inspect the message delivery to see each provider result.

Content is rendered before enqueue. Recipients are bound to a fingerprint of their configuration. A changed binding or revoked permission blocks delivery. Successful, ambiguous and blocked sends discard stored content. Pending and failed content must be protected by the database's access and retention policy. Idempotent transports get a stable delivery ID per recipient and up to five automatic attempts. Failed jobs allow bounded manual retries. An uncertain non-idempotent send is marked ambiguous for operator reconciliation, including a worker loss after sending. Never automatically resend such a message.
