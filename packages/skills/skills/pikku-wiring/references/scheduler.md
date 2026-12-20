# Pikku Scheduled Tasks

## Contents

- API Reference
- Usage Patterns
- Complete Example

## API Reference

### `wireScheduler(config)`

```typescript
import { wireScheduler } from '#pikku/scheduler'

wireScheduler({
  name: string,            // Unique scheduler name
  schedule: string,        // Cron expression
  func: report,            // No input or output
  serviceAccount?: string, // Declared service account name
  tags?: string[],         // Targets tag middleware — see pikku-middleware
  middleware?: PikkuMiddleware[],
})
```

### Giving a cron an identity

Use a service account to give a scheduled task an identity independent of the person
who configured it. Keep the scope on the protected function. Declare the account
with literal system role names, then bind it only to the scheduled entry point.
Read the caller from `wire.session` as usual. On resume, Pikku resolves the
stored user ID again and checks the original schedule binding and live roles.

```ts
import { defineServiceAccount } from '#pikku/scopes'
import { wireScheduler } from '#pikku/scheduler'

defineServiceAccount({ 'finance-automation': { roles: ['accountant'] } })
wireScheduler({
  name: 'dailySalesReport',
  schedule: '0 6 * * *',
  serviceAccount: 'finance-automation',
  func: dailySalesReport,
})
```

[Provision the account](../../pikku-auth/references/machine-auth.md#scheduled-service-accounts)
in each stage. A bound schedule refuses an explicit session, an unresolved account
or stale wiring metadata. A direct RPC to the same function uses the caller's grants.

An unbound task can establish its own session in middleware.

```typescript
wireScheduler({
  name: 'bookingLifecycleDaily',
  schedule: '0 3 * * *',
  middleware: [cronSession],
  func: bookingLifecycleDaily,
})
```

`runScheduledTask` builds its wire with a `sessionService`, so a `setInitialSession`
here is the session the function is frozen with.

A scheduler service running an unbound task on someone's behalf can pass a session
directly instead: `runScheduledTask({ name, session })`.

### Wire Object (`wire.scheduledTask`)

Inside scheduled functions:

```typescript
wire.scheduledTask.name // Scheduler name
wire.scheduledTask.schedule // Cron expression string
wire.scheduledTask.executionTime // Date this execution was triggered
wire.scheduledTask.skip(reason?) // Abort this execution — THROWS, never returns
```

**`skip()` aborts by throwing.** It reads like an early return but it is not:
nothing after the call runs, so there is no need to `return` afterwards. The
consequence that bites is in middleware — a `try/catch` around `await next()`
will catch a skip and report it as a failure. If your middleware distinguishes
success from failure, let the skip pass through rather than logging it as an
error.

### Tracing

Each cron firing starts a new trace, on `wire.trace`. A delayed call fires on the
trace passed as the last argument of `scheduleRPC`: a workflow sleep passes the
run's, and nothing passes it for you elsewhere, so use `wire.rpc.traceparent`.

### Cron Expression Reference

```
┌───────────── minute (0-59)
│ ┌───────────── hour (0-23)
│ │ ┌───────────── day of month (1-31)
│ │ │ ┌───────────── month (1-12)
│ │ │ │ ┌───────────── day of week (0-7, 0 and 7 = Sunday)
│ │ │ │ │
* * * * *
```

Common patterns:

| Expression    | Meaning                    |
| ------------- | -------------------------- |
| `*/5 * * * *` | Every 5 minutes            |
| `0 9 * * *`   | Daily at 9:00 AM           |
| `0 9 * * 1`   | Every Monday at 9:00 AM    |
| `0 0 1 * *`   | First of month at midnight |
| `0 */6 * * *` | Every 6 hours              |
| `30 2 * * 0`  | Sundays at 2:30 AM         |

## Usage Patterns

### Basic Scheduled Task

```typescript
const dailySummary = pikkuVoidFunc({
  title: 'Daily Summary',
  func: async ({ db, emailService, logger }) => {
    logger.info('Generating daily summary')
    const stats = await db.getDailyStats()
    await emailService.sendSummary(stats)
  },
})

wireScheduler({
  name: 'dailySummary',
  schedule: '0 9 * * *',
  func: dailySummary,
})
```

### Using the Wire Object

```typescript
const weeklyCleanup = pikkuVoidFunc({
  title: 'Weekly Cleanup',
  func: async ({ db, logger }, _input, wire) => {
    logger.info(`Running: ${wire.scheduledTask.name}`)
    logger.info(`Schedule: ${wire.scheduledTask.schedule}`)
    logger.info(`Execution time: ${wire.scheduledTask.executionTime}`)

    const staleCount = await db.countStaleTodos()
    if (staleCount === 0) {
      wire.scheduledTask.skip('No stale todos found') // throws — nothing below runs
    }

    await db.deleteCompletedTodos({ olderThan: '30d' })
    logger.info(`Cleaned ${staleCount} stale todos`)
  },
})

wireScheduler({
  name: 'weeklyCleanup',
  schedule: '0 0 * * 0',
  func: weeklyCleanup,
})
```

### Scheduler Middleware

```typescript
const schedulerMetrics = pikkuMiddleware(
  async ({ logger }, { scheduledTask }, next) => {
    const start = Date.now()
    logger.info(`Task started: ${scheduledTask.name}`)

    try {
      await next()
      logger.info(`Task completed: ${scheduledTask.name}`, {
        duration: Date.now() - start,
      })
    } catch (error) {
      logger.error(`Task failed: ${scheduledTask.name}`, {
        error: error.message,
        duration: Date.now() - start,
      })
      throw error
    }
  }
)

wireScheduler({
  name: 'dailySummary',
  schedule: '0 9 * * *',
  func: dailySummary,
  middleware: [schedulerMetrics],
})
```

## Complete Example

```typescript
// functions/scheduled.functions.ts
export const dailySummary = pikkuVoidFunc({
  title: 'Daily Summary',
  func: async ({ db, emailService, logger }) => {
    const stats = await db.getDailyStats()
    await emailService.sendSummary(stats)
    logger.info('Daily summary sent', { stats })
  },
})

export const cleanupExpired = pikkuVoidFunc({
  title: 'Cleanup Expired',
  func: async ({ db, logger }, _input, wire) => {
    const count = await db.countExpiredSessions()
    if (count === 0) {
      wire.scheduledTask.skip('No expired sessions') // throws — nothing below runs
    }
    await db.deleteExpiredSessions()
    logger.info(`Cleaned ${count} expired sessions`)
  },
})

export const syncInventory = pikkuVoidFunc({
  title: 'Sync Inventory',
  func: async ({ inventoryApi, db, logger }) => {
    const updates = await inventoryApi.getChanges()
    await db.applyInventoryUpdates(updates)
    logger.info(`Synced ${updates.length} inventory changes`)
  },
})

// wirings/scheduler.wiring.ts
wireScheduler({
  name: 'dailySummary',
  schedule: '0 9 * * *',
  func: dailySummary,
})
wireScheduler({
  name: 'cleanupExpired',
  schedule: '0 */6 * * *',
  func: cleanupExpired,
})
wireScheduler({
  name: 'syncInventory',
  schedule: '*/15 * * * *',
  func: syncInventory,
})
```
