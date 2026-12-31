# Atomic functions on Valkey

Use an atomic function when competing requests must make a decision against the same state and commit the resulting writes before another request can intervene. For expiring JSON values see [cache](cache.md). For a single fixed-window counter see [rate limits](rate-limits.md).

## Reserve inventory

Export the operation from an inspected source file. Each counter starts at zero.

```ts
import { pikkuAtomicFunc } from '@pikku/core/services'
import { z } from 'zod'

export const reserveStock = pikkuAtomicFunc({
  name: 'Reserve stock',
  description: 'Reserve units only when the entire order fits.',
  input: z.object({ sku: z.string(), units: z.int().positive() }),
  output: z.object({ accepted: z.boolean(), remaining: z.int() }),
  func: async (store, { sku, units }) => {
    const available = await store.get('stock', sku)
    if (available < units) return { accepted: false, remaining: available }

    await store.decrement('stock', sku, units)
    return { accepted: true, remaining: available - units }
  },
})
```

Run `pikku all` to generate `.pikku/atomic/pikku-atomic.gen.ts`. Import the generated operations in the host and supply the resulting singleton to Pikku. For a connected ioredis client, use the following setup.

```ts
import { createValkeyAtomicStore } from '@pikku/redis'
import { atomicFunctions } from './.pikku/atomic/pikku-atomic.gen.js'

const atomicStore = await createValkeyAtomicStore(
  (command, args) => client.call(command, ...args),
  atomicFunctions,
  'shop'
)
```

Declare `atomicStore: AtomicStoreService` on your application's singleton services. Application code passes the declaration and its typed input.

```ts
const result = await atomicStore.run(reserveStock, { sku: 'mug', units: 2 })
```

For this example the host owns a hash named `shop:stock` with a counter per SKU. Use a distinct prefix per trust boundary. The deployed library is shared across clients, and each call supplies its own prefixed keys.

## Supported body

- Use an inline async arrow with a store parameter and a flat destructured input. Use `const` locals, property reads, safe integer arithmetic (`+`, `-`, `*`), comparisons and boolean conditions.
- Check every refusal with `if (condition) return ...` before the main writes. A refusal may write too: `if (full) { await store.increment('refused', id, 1); return false }`. End with a return. Use JSON scalars or objects with explicit fields and integer numeric values.
- Await store operations. `get` reads an integer counter, `read` reads a string field or null, `exists` checks a key, `remaining` reads the milliseconds until a key expires (zero when it never does), and `active` counts unexpired leases. Writes include `set`, `del`, `increment`, `decrement`, `lease`, `release`, `append` and `expire`. Call `expire` after writing the key, since a missing key has nothing to expire. Write each hash field at most once.
- Use literal bucket names or top-level input fields for keys. Validate dynamic keys with the input schema. Use `for (const item of items)` for a single level of iteration over input arrays of at most 64 items. External calls, captured values, arbitrary JavaScript and nested loops fail compilation.

## Snapshots and versioned updates

Read lease IDs with `await store.expired('holds', limit)`. The store uses its own clock and returns the oldest deadlines first. The limit must be 1–1,000. Use `fieldCount` and `streamLength` for counts. For a complete set of integer counters, `await store.counters('stock', limit)` rejects a hash larger than the requested limit (1–4,096). Use `ids.length` on the returned lease list to guard writes when no leases have expired. An empty hash returns `{}` and an empty lease list returns `[]`.

For a versioned edit, read the current revision and reject a stale writer before staging any writes. Passing null to `set` deletes the field. Keep the revision in a separate hash so a stale writer cannot recreate the deleted value. `appendFields(stream, fields, maxLength)` accepts 1–64 string or integer fields and approximately trims the stream to a positive maximum length. Use `append` for records that must be kept until delivery. The Redis gateway adapter rejects `appendFields` on its `receipts` stream, including when a function chooses the stream from its input. Gateway prefixes accept only ASCII letters, digits, underscores and hyphens so a key cannot cross into a nested prefix.

## Operational limits

`createValkeyAtomicStore` sends each call to one Valkey. On a cluster, all keys of an operation must share a hash slot, so give it a prefix in braces, such as `{shop}`, and install the library on every primary. The AI gateway and `RedisRateLimitService` do both themselves. At startup it checks for the compiled library and installs it if missing. A different compiled version gets its own name, so existing replicas can keep calling their version. Retire unused libraries after draining old replicas. Use a trusted build and limit function loading to the deployment or host.

Each invocation validates input, sends one `FCALL`, then validates the reply. The library stages writes and checks key types, counter ranges and permissions before applying them. Valkey isolates the call from other clients. It has no general rollback for a command failure. A lost response or invalid output can occur after writes commit. Use a request ID and check it in the operation before retrying a charge. Choose persistence and eviction policies appropriate to the data.
