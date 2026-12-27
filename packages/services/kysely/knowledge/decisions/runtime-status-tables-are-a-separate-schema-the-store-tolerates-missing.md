---
type: decision
title: Runtime status tables are a separate schema the trigger source store tolerates missing
description: pikku_listener_status and pikku_messaging_status are the runtime-status schema, owned by triggerSourceStore, and init records no status instead of throwing when they have not been migrated
tags: schema, triggers
---

# Runtime status tables are a separate schema the trigger source store tolerates missing

`KyselyTriggerSourceStore.init` calls `requirePikkuSchema` for the
`trigger-source` schema, which throws when `pikku_trigger_source` is absent
(the runtime creates no tables). The listener and messaging status tables are a
second schema, `runtime-status` (`src/schema/runtime-status.schema.ts`), also
owned by `triggerSourceStore`, so `pikku db generate` writes a migration for
them in any project that wires the store.

`init` checks that schema on its own and, when the tables are missing, keeps
working for webhook sources and turns `recordListenerStatus` and
`recordMessagingStatus` into no-ops and the two list methods into empty lists.
Folding the tables into `trigger-source` would have made every app that upgrades
before migrating fail `init`, and `initOrWarn` would then replace the store with
the in-memory one.

Both tables key on `name` and hold nullable timestamps, so a status is a patch:
the upsert sets only the columns an event carries, and a `lastFiredAt` write
cannot clear a `state`. The golden file `framework-schemas.golden.json` carries
the DDL for the three dialects.

`hasPikkuSchema` answering false means "not migrated"; the check throwing (a
dropped connection) is a different warning. Neither is final: the next
status call after 30 seconds (doubling to 10 minutes) checks again, so an app
that migrates while running recovers. The monotonic timestamps (`lastFiredAt`,
`lastMessageAt`, `verifiedAt`) keep the greater of old and new in the upsert,
and `state`, `startedAt` and the error yield to a row with a later `startedAt` or error.

**What this rules out:** adding the status columns to `pikku_trigger_source`,
and a store whose `init` fails for want of tables only the status needs.
