# Running a Pikku server

`pikku dev`, `pikku serve` and the generated standalone binary load the wiring, create services and manage the server. Declare any application startup and shutdown work with `pikkuServerLifecycle`.

```typescript
// src/lifecycle.ts
import { pikkuServerLifecycle } from '#pikku/setup'

export const lifecycle = pikkuServerLifecycle({
  afterStart: async ({ logger }) => {
    logger.info('accepting traffic')
  },
  beforeStop: async ({ logger }) => {
    logger.info('stopping')
  },
})
```

If the application needs hooks, export one lifecycle declaration. The inspector finds it by the wrapper call. Use `beforeStop` for work that still needs a live service. Per-request runtimes such as Workers have different lifetimes. See `pikku-services` for ordering and `pikku-deploy` for provider details.
