# Messaging

Use direct sends for synchronous operations that require the provider result. Use declared messages for runtime routing. The application owns the message types and renderers. An administrator can change the destinations without changing the application.

## Register a platform

In an app, import `wireMessaging` from `#pikku/messaging`. For outbound delivery,
pass a provider as the adapter. The return value retains the provider's direct
send type. A registry built with `createMessaging()` discovers wired providers
for managed delivery. Register each name once and create the host's catalog
after bootstrap has loaded the wirings.

```ts
import { wireMessaging } from '#pikku/messaging'
import { createEmailProvider } from '@pikku/core/messaging'

export const mail = wireMessaging({
  name: 'email',
  adapter: createEmailProvider(emailService),
})
```

In a Pikku function, use `await messaging.email.send({ to, subject, text })`
for direct delivery. The inspector uses that literal key to include the provider.
Always send with the service: `mail.send()` on the exported provider goes around
the host's `messageDeliveryService` and is an error (`PKU959`).
Replace any `createMessaging().add(...)` calls with exported `wireMessaging`
declarations. Only `wireMessaging` registers providers.

Use `messaging.send(message, data, options)` to apply configured routes.
For runtime routing between declared providers, set
`dynamicServices: ['messaging']` on the calling function. A routed send reads
the current providers. Each `catalog()` returns a snapshot.

For conversations, specify the transport, adapter and handler. The optional
`provider` lets one registration also send new messages through the router.

```ts
wireMessaging({
  name: 'slack',
  type: 'webhook',
  route: '/webhooks/slack',
  adapter: slackAdapter,
  provider: createTextProvider(createSlackConnector(client)),
  func: onSlackMessage,
})
```

Use `wire.messaging.reply({ text })` or return `{ text }` in the handler.
Both send to the originating conversation, including its Slack thread.

## Share handlers across providers

A portable handler accepts `InboundMessage` and returns `OutboundMessage` or
nothing. All providers expose `senderId`, `text` and the original event as
`raw: unknown`. Attachments and metadata are optional.

For provider-specific behavior, use the types exported by the adapter. The
adapter's `parse` result determines the allowed handler input. Its `send`
message parameter determines which replies the handler can return.

```ts
import { pikkuSessionlessFunc } from '#pikku/function'
import type {
  SlackInboundMessage,
  SlackOutboundMessage,
} from '@pikku/addon-slack/messaging'

export const channelInfo = pikkuSessionlessFunc<
  SlackInboundMessage,
  SlackOutboundMessage
>({
  func: async (_, message) => ({
    text: message.metadata.channelId,
    richContent: { blocks: [{ type: 'divider' }] },
  }),
})
```

Wiring this handler to WhatsApp is a type error. An inline handler also
gets a typed `wire.messaging.reply`. A separately declared Pikku function can
run on other transports, so its `wire.messaging` is optional. Return a typed
reply for native content in a standalone function.

Adapter authors implement `MessagingAdapter<Input, Reply>`. Extend
`InboundMessage` with the metadata your parser guarantees and use
`OutboundMessage<NativeContent>` for your reply. Keep the concrete adapter
type when you pass it to `wireMessaging`. For an annotated factory use
`PikkuMessagingAdapterFactory<typeof adapter>` from `#pikku/messaging`.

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
import { createMessaging, MessageRouter } from '@pikku/core/messaging'
import { KyselyMessagingStore } from '@pikku/kysely'

const router = new MessageRouter({
  scope: trustedPartitionId,
  store: new KyselyMessagingStore(db),
  authorize: checkCurrentGrant,
})
const messaging = createMessaging({
  messages: { incidentDeclared },
  enqueue: router.sender('incident-worker'),
})

const catalog = messaging.catalog()
await router.configure(
  catalog,
  adminId,
  {
    connections: [{ id: 'mail', provider: 'email', credentialId: 'default' }],
    destinations: [
      { id: 'ops', connection: 'mail', target: 'ops@example.org' },
    ],
    routes: [
      {
        id: 'urgent',
        message: 'incidentDeclared',
        when: { field: 'severity', equals: 'critical' },
        destinations: ['ops'],
      },
    ],
  },
  0
)
```

The messaging scaffold uses `messagingHost`. With a configured database, run `pikku all` then `pikku db generate` and review the runtime migration before running `pikku db migrate`. Pikku includes `pikku_messaging` from the Kysely schema and marks stored content as personal data. No app table declaration is needed. When using the SQL store directly without the host, apply `messagingSchema` explicitly. For a table created by hand, reuse `messagingSchema.tables.pikkuMessaging.columns` in a `declareOnly` entry in `db/tables.ts` to carry its annotations.

Use an opaque, stable partition ID unique to the organization, project, stage and tenant. Select it from authenticated host context. Authorize the principal, operation, message, destination and credential binding. Keep a worker's sender private to trusted code. Use a user-bound sender for user actions. Direct provider access is privileged. It bypasses managed routing and should never be offered as a general-purpose agent tool.

The first configuration uses revision zero. Later edits must pass the revision from `router.configuration(adminId)`. One conditional write replaces the connections, destinations and routes together. Conditions compare a top-level validated field to a scalar with strict equality. Matching routes combine their destinations. Explicit destination overrides require a target grant. No matching destinations fails the send. Store credential references only. The default email provider uses the supplied transport. For multiple connections pass a second argument to `createEmailProvider` that resolves the transport from the trusted scope, connection ID and credential ID.

## Send and dispatch

```ts
const { deliveryId } = await messaging.send(
  incidentDeclared,
  {
    subject: 'checkout',
    severity: 'critical',
    error: 'HTTP server error',
    url: 'https://example.org/incidents/123',
  },
  { idempotencyKey: eventId }
)

for (const id of await router.due()) {
  await router.dispatch(catalog, id)
}
const receipt = await router.get(adminId, deliveryId)
```

Run dispatch independently of the caller. A scan returns up to 100 due deliveries. One dispatch claims one recipient. Multiple workers can share the same database. A stable key identifies one request for that principal and partition. Replay returns the original delivery ID. Using it for a different payload is rejected.

An incident sink can call `createIncidentMessageSink({ id, messaging, message, data })` from `@pikku/core/incidents`. Map the incident event to the declared payload in `data`. Register the sink with the existing incident event map. Its receipt references the accepted job. The router advertises idempotent enqueue. A custom sender must explicitly guarantee key-based deduplication to opt in to automatic retries of uncertain handoffs. Inspect the message delivery to see each provider result.

Content is rendered before enqueue. Recipients are bound to a fingerprint of their configuration. A changed binding or revoked permission blocks delivery. Successful, ambiguous and blocked sends discard stored content. Pending and failed content must be protected by the database's access and retention policy. Idempotent transports get a stable delivery ID per recipient and up to five automatic attempts. Failed jobs allow bounded manual retries. A lease that expires while checking permissions can be reclaimed without consuming a send attempt. An uncertain non-idempotent send is marked ambiguous for operator reconciliation, including a worker loss after sending. Never automatically resend such a message.

A recipient that was not reached has a `reason`, also in its history: `credential`, `recipient`, `rate-limited`, `refused`, `unavailable`, `unreachable` or `unknown` from the provider, and `destination-changed`, `route-removed`, `message-removed`, `provider-changed`, `not-allowed` or `interrupted` from the router. It is one of these codes, never the provider's own text, which may quote an address, the message or a key.

A provider that is certain nothing was sent throws `new MessageNotSentError(reason)` from `@pikku/core/messaging`. The delivery is then `failed`, keeps its content and can be retried by hand, also on a non-idempotent transport. Throw it only when no attempt inside that call can have got through: a refused connection after an earlier attempt that timed out is not certain. Any other error, a refused connection included, leaves a non-idempotent send ambiguous. The built-in email and text providers throw it when the recipient is not valid or the connection's credentials can't be resolved.

After checking the provider's records, a reviewer can call `reconcileMessageDelivery({ deliveryId, targetId, outcome, evidenceId })`. Use an opaque evidence ID from your audit system. The router checks the reviewer's grant on the specific message and destination. It stores a digest of the decision and records who reviewed it and when. Keep the underlying evidence separately.

Only ambiguous sends on non-idempotent transports are eligible. Provider acceptance records `delivered`, and confirmed refusal records `rejected`. Both outcomes are final. An identical review by the same reviewer is safe to repeat. Conflicting decisions fail. Reconciliation never sends anything, acknowledges an incident or proves that a person read the message. Leave uncertain outcomes ambiguous.

## Enable the management API

Set `"scaffold": { "messaging": { "mcp": true } }` in `pikku.config.json` and regenerate. Use `"messaging": true` to leave MCP off. Build both in `pikkuServices`: `messagingHost`, and `messaging` on top of the host's. The host's carries `messaging.email`, so returning the registry alone loses it and is `PKU726`.

```ts
import { createMessaging, createMessagingHost } from '@pikku/core/messaging'

const registry = createMessaging({ messages: { incidentDeclared }, enqueue })
const messagingHost = createMessagingHost({
  catalog: registry.catalog(),
  resolve: (session) => resolveAuthorizedRouter(session),
  partitions: () => listWorkerRouters(),
})

return {
  ...existingServices,
  messaging: { ...existingServices.messaging!, ...registry },
  messagingHost,
}
```

Under `pikku dev`, Studio calls these functions as the principal `studio`, with the scopes to read, configure and retry. `resolve` must return a router for that session and `authorize` must accept that principal, or Studio's messaging screen is refused. Accept it only in development, and only for `read`, `configure` and `retry`: it never sends or reconciles. Studio gets those scopes only when the app has the functions this scaffold generates, recognized by name. It can then call any function that requires one of them. Another function that requires a `messaging` scope, yours or an addon's, does not give Studio that scope.

The resolver must check current membership and return one router for the authenticated session or undefined. The worker enumerates trusted partitions independently of requests. The scheduler calls `flush()` once per minute. For urgent delivery also invoke it from a worker on enqueue. Keep the scheduler for recovery. Each pass attempts up to 100 recipients per partition, rotating through due deliveries and processing up to eight jobs concurrently.

| System role            | Scopes                                               | Functions                                                                              |
| ---------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| pikkuMessagingViewer   | messaging:read                                       | listMessages, listMessagingProviders, listMessageDeliveries, getMessageDelivery        |
| pikkuMessagingSender   | messaging:send                                       | sendMessage                                                                            |
| pikkuMessagingReviewer | messaging:read, messaging:reconcile                  | Viewer operations, reconcileMessageDelivery                                            |
| pikkuMessagingAdmin    | messaging:read, messaging:configure, messaging:retry | Viewer operations, getMessagingConfiguration, configureMessaging, retryMessageDelivery |

Only viewer operations are offered as MCP tools. Delivery status includes principal IDs, destination IDs, provider references and attempt history. Keep IDs opaque and omit sensitive information from references. Configuration includes addresses and credential references. Sending requires a message ID, data and an idempotency key. A destination override requires a separate target grant in the router. Administration alone never confers send privileges. The application must enforce current permissions in the router for coarse operations and the specific resources requested, including at dispatch.

The generated functions answer 403 without a grant, 404 for an unknown delivery to retry or reconcile, 409 for a stale `expectedRevision`, a reused idempotency key or a delivery that cannot be retried, 413 for an oversized configuration or message, and 400 for other invalid input. `messaging.send` in application code throws a plain error instead, so an application mistake is a 500 and never blames the visitor.

## Chat delivery

Use `createTextProvider(createSlackConnector(client))` for Slack delivery. Import the connector from `@pikku/addon-slack/messaging`. The client is the authenticated addon API service. Pass a second argument to `createTextProvider` to resolve connectors per credential and scope. Without a resolver only the credential ID `default` is accepted. Direct sends take `{ to, text }`. Routed overrides return `{ text }` and cannot change the destination.
