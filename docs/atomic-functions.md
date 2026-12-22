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
- Check every refusal with `if (condition) return ...` before writing. End with a return. Use JSON scalars or objects with explicit fields and integer numeric values.
- Await store operations. `get` reads an integer counter, `read` reads a string field or null, `exists` checks a key, and `active` counts unexpired leases. Writes include `set`, `del`, `increment`, `decrement`, `lease`, `release` and `append`. Write each hash field at most once.
- Use literal bucket names or top-level input fields for keys. Validate dynamic keys with the input schema. Use `for (const item of items)` for a single level of iteration over input arrays of at most 64 items. External calls, captured values, arbitrary JavaScript and nested loops fail compilation.

## Operational limits

The adapter targets a single Valkey instance. At startup it checks for the compiled library and installs it if missing. A different compiled version gets its own name, so existing replicas can keep calling their version. Retire unused libraries after draining old replicas. Use a trusted build and limit function loading to the deployment or host.

Each invocation validates input, sends one `FCALL`, then validates the reply. The library stages writes and checks key types, counter ranges and permissions before applying them. Valkey isolates the call from other clients. It has no general rollback for a command failure. A lost response or invalid output can occur after writes commit. Use a request ID and check it in the operation before retrying a charge. Choose persistence and eviction policies appropriate to the data.
