# Pikku Trigger Wiring

## Contents

- API Reference
- Starting triggers
- Webhook sources
- Usage Patterns
- Complete Example

## Where each kind runs

|                                             | `wireTriggerSource`                                       | `wireTriggerWebhookSource`           |
| ------------------------------------------- | --------------------------------------------------------- | ------------------------------------ |
| What it is                                  | A long-lived subscription (a socket, a poller)            | An HTTP route the provider pushes to |
| Runs in                                     | The trigger worker: `pikku dev`, or the standalone deploy | Every API instance                   |
| Serverless targets (no long-running worker) | ❌ never starts                                           | ✅                                   |
| Node container on a serverless provider     | ❌ no trigger service is started                          | ✅                                   |

**`wireTriggerSource` does not run on serverless targets.** Their deploys have
no trigger-worker unit, so a source wired for one never starts and its
`wireTrigger` consumers never fire. `pikku deploy plan` warns when that is the
case. When the target is serverless, choose a webhook source (below) when the
provider can push, or poll from a `wireScheduler` task that calls the same
target function. Keep `wireTriggerSource` for the standalone provider and
`pikku dev`. A source's `setInterval` is also what PKU731 rejects in app code.

## API Reference

All three come from `#pikku`. A trigger is deliberately split in two: the
**source** owns the connection to the outside world and the **trigger** names the
function to run, so one source can be swapped (Redis → PG) without touching the
handler, and a handler can exist before any source is wired.

### `wireTrigger(config)`

Define the target function that handles trigger events:

```typescript
import { wireTrigger } from '#pikku/trigger'

wireTrigger({
  name: string, // Trigger name (matches source)
  func: PikkuFunc, // Function to call when event fires
  description?: string,
  tags?: string[],
})
```

### `wireTriggerSource(config)`

Define the event source that fires triggers:

```typescript
import { wireTriggerSource } from '#pikku/trigger'

wireTriggerSource({
  name: string, // Must match a wireTrigger name
  func: PikkuTriggerFunc, // Source function (sets up the listener)
  input: object, // Configuration handed to the source
})
```

`input` is required whenever the source function declares an input type, and the
name must be unique — wiring the same source name twice throws
`Trigger source already exists`.

### `pikkuTriggerFunc<TInput, TEvent>`

A trigger source function runs **once at startup**, not once per event. It sets
up a listener, calls `trigger.invoke(...)` for each event it sees, and returns a
teardown function:

```typescript
import { pikkuTriggerFunc } from '#pikku/trigger'

const source = pikkuTriggerFunc<
  InputType, // Configuration input
  EventType // Shape of events it emits
>(async (services, input, { trigger }) => {
  // Set up listener...
  trigger.invoke(eventData) // Fire the trigger

  // Return cleanup function
  return async () => {
    /* teardown */
  }
})
```

It receives **singleton services only** — there is no session, no request and no
per-wire services, because a listener outlives every event it will ever emit.
The config-object form (`pikkuTriggerFunc({ func, title, description, tags,
input, output })`) is also accepted when you want schemas or metadata on the
source.

### Events that belong to a user

A source that watches something on a user's behalf — polling each connected
user's mailbox, say — names that user as the second argument to `invoke`:

```typescript
for (const userId of await credentialService.getUsersWithCredential('gmail')) {
  for (const message of await fetchNewMessages(userId)) {
    trigger.invoke(message, { pikkuUserId: userId })
  }
}
```

The target then runs as that user, exactly like a queue job or workflow run
carrying a `pikkuUserId`: its `type: 'wire'` credentials and its stored session
resolve for them, and a workflow target records them on the run. Without the
option the target runs as nobody.

The user is the source's assertion, not the event's — it is a separate argument
so nothing in the event data can set it. Pass only a user the source has
established itself, such as the one whose credential it just polled with, and
never an id read out of the event.

## Starting triggers

Nothing fires until a `TriggerService` is started. For a single process,
`InMemoryTriggerService` walks every wired source that has at least one matching
target and sets it up:

```typescript
import { InMemoryTriggerService } from '@pikku/core/services/in-memory-trigger'

const triggerService = new InMemoryTriggerService()
await triggerService.start()
// on shutdown
await triggerService.stop() // runs every source's teardown
```

A source with no matching `wireTrigger` is logged and skipped rather than
erroring — the two halves are wired independently, so a half-wired trigger is a
normal intermediate state.

**If a wiring is silently skipped**, look for
`Skipping trigger … metadata not found` in the logs. Both wirings read metadata
generated by the inspector, and it warns rather than throwing; the usual fix is
the one the warning suggests — move the wiring into its own file so codegen
picks it up.

## Seeing whether a listener is running

With a `triggerSourceStore` wired, the trigger runner records each listener
source's `state` (`running`, `stopped`, `failed`), `startedAt`, `lastFiredAt`
(coalesced to one write per 30s) and the last error from starting or tearing
it down. Read it with `admin:triggerListenerStatus` (`admin:triggers:read`).
`pikku all` also writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json`
naming every `disabled` trigger and every listener source; a source whose `func`
is not a named function is listed there but has no runtime meta and never
starts. No store means nothing is recorded. See `docs/runtime-status.md`.

## Webhook sources

When the outside world pushes to you (Stripe, GitHub, Slack), the source is an
HTTP route, not a listener. `wireTriggerWebhookSource` declares it; triggers
subscribe to its events as `<source>:<event>`:

```ts snippet:wireTriggerWebhookSource

```

- The route is `POST /webhooks/<name>` unless `method`/`route` say otherwise.
  `method` may be a list, e.g. `['get', 'post']` for a provider that verifies
  the URL with a GET and delivers events with a POST, or `['head', 'post']`
  for one that checks the URL with a HEAD. A HEAD is answered with a `200`
  before `verify` or `receive` run. It needs no session.
- `events` maps each event name to a schema. An event that fails its schema is
  logged and dropped; so is one no `wireTrigger` listens for. Both still get a
  `200`, so the provider does not retry forever.
- `receive(services, { body, headers, method, url, query }, { http })` gets the
  **raw bytes** and only parses them: it returns `{ events: [{ name, id?, data }] }`.
  A handshake returns nothing and answers through `http.response`
  (`http.response.header('x-hook-secret', secret)`,
  `http.response.json({ challenge })`), which is sent only then. Throwing
  rejects the request with the error's status (`UnauthorizedError` → 401).
  Omitted, the JSON body becomes one event dispatched to a trigger named just
  `<source>`.
- A named `receive` is declared with `pikkuWebhookReceive` from `#pikku/trigger`
  (`#pikku/addon/trigger` in an addon), never `pikkuSessionlessFunc`: it is
  public, typed to the request, and never callable as an RPC. The inspector
  rejects any other wrapper. `parseJson` from `#pikku/utils`
  (`#pikku/addon/utils`) parses the bytes and answers a body that is not JSON
  with a 400:

  ```ts snippet:pikkuWebhookReceive

  ```

- Every accepted event is queued on `pikku-incoming-webhooks` and run by a
  generated worker, so the provider is answered quickly and a failing trigger is
  retried by the queue. This needs a `queueService` and an
  `incomingWebhookService: new IncomingWebhookService(queueService)` in your
  singleton services. The event `id` becomes the job id.
- With a database, use `KyselyIncomingWebhookService(queueService, db)` from
  `@pikku/kysely` instead (and `await service.init()`). It keeps a receipt per
  event, so a provider's redelivery of an event already accepted is dropped
  even on queues that ignore job ids, and records each attempt and its last
  error. Its `webhookReceipt` table comes from `pikku db generate`; `pikku dev`
  and `pikku serve` use it when a Kysely database is configured.
- Signature checks belong in `verify`, never in `receive`. pikku runs it on
  every request against the secret in the credential
  `<name>WebhookSecret` (camelCased: `microsoft-outlook` →
  `microsoftOutlookWebhookSecret`; `credential` overrides it). Declaring
  `verify` declares that credential as a singleton string, so there is no
  `defineCredential` and no service holding the secret; `credentialDescription`
  tells whoever sets it where to find it. Pick the declared form that matches
  the provider:
  - `{ hmac: { header, prefix?, algorithm, encoding, secretEncoding? } }`:
    a signature over the raw body in one header (GitHub, Shopify, Linear).
  - `{ token: { header, prefix? } }`: the provider echoes the shared secret
    (GitLab, Telegram).
  - `{ publicKey: { header, algorithm?, dsaEncoding? } }`: signed with the
    provider's private key; the stored secret is its PEM public key (Wise).
  - Anything else (a timestamp in the signed payload, a signature in the body
    or query, a URL in the signed string) is a function
    `(request, secret, services) => boolean | Promise<boolean>`, built from `hmacDigest`,
    `verifyHmacSignature`, `verifyPublicKeySignature` and
    `timingSafeStringEqual` in `@pikku/core/hmac` (all but the last are
    async: `await` them).

  A request with a body that fails is refused with a 401. A bodiless request
  that fails (a validation token in the query) still reaches
  `receive` so it can answer the handshake, but any events it returns are
  refused. A handshake that hands over the secret (Asana) stores it with
  `credentialService.set` under the same credential name.

`check`, `setup` and `teardown` register the route with the provider. Each gets
`{ url, label, events, previous? }`, where `events` are only the ones some
trigger subscribes to. The CLI runs them:

```bash
pikku webhooks status   --url https://api.example.com --labelPrefix shop:prod
pikku webhooks setup    --url https://api.example.com --labelPrefix shop:prod
pikku webhooks teardown --url https://api.example.com --labelPrefix shop:prod --previous state.json
```

Each prints one JSON line per source (`ok`, `missing`, `drifted`, `created`,
`updated`, `unchanged`, `manual`, `deleted`, `absent`, `skipped`, `failed`). `setup` only
runs where `check` does not report `ok`. A `setup` that gets a signing secret
from the provider stores it with `credentialService.set`, and `teardown`
deletes it, so a new secret needs no deploy and never reaches stdout. Any step can be
`ref('<addon>:<fn>')` to use an addon's implementation.

## Usage Patterns

### Redis Pub/Sub Source

```typescript
const redisSubscribe = pikkuTriggerFunc<
  { channels: string[] },
  { channel: string; message: any }
>(async ({ redis }, { channels }, { trigger }) => {
  const subscriber = redis.duplicate()

  subscriber.on('message', (channel, message) => {
    trigger.invoke({ channel, message: JSON.parse(message) })
  })

  await subscriber.subscribe(...channels)

  return async () => {
    await subscriber.unsubscribe()
    await subscriber.quit()
  }
})

// Target function
const onOrderEvent = pikkuSessionlessFunc({
  title: 'On Order Event',
  func: async ({ db, logger }, { channel, message }) => {
    logger.info(`Order event on ${channel}`, message)
    await db.processOrderEvent(message)
  },
})

// Wire them together
wireTrigger({
  name: 'order-events',
  func: onOrderEvent,
})

wireTriggerSource({
  name: 'order-events',
  func: redisSubscribe,
  input: { channels: ['orders:created', 'orders:updated'] },
})
```

## Complete Example

```typescript
// functions/triggers.functions.ts
const pgListen = pikkuTriggerFunc<{ channel: string }, { payload: any }>(
  async ({ db }, { channel }, { trigger }) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(channel)) {
      throw new Error(`Invalid channel name: ${channel}`)
    }
    const client = await db.pool.connect()

    client.on('notification', (msg) => {
      trigger.invoke({ payload: JSON.parse(msg.payload) })
    })

    await client.query(`LISTEN ${channel}`)

    return async () => {
      await client.query(`UNLISTEN ${channel}`)
      client.release()
    }
  }
)

const onUserCreated = pikkuSessionlessFunc({
  title: 'On User Created',
  func: async ({ emailService, logger }, { payload }) => {
    logger.info('New user created', { userId: payload.id })
    await emailService.sendWelcome(payload.email)
  },
})

// wirings/triggers.wiring.ts
wireTrigger({ name: 'user-created', func: onUserCreated })
wireTriggerSource({
  name: 'user-created',
  func: pgListen,
  input: { channel: 'user_created' },
})
```
