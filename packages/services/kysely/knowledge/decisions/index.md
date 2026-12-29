---
type: overview
title: Decisions
description: How encrypted columns are wrapped, and which key wraps them
---

# Decisions

<!-- pikku:knowledge-index -->

- [A build carries what it declares, not how to work it out](a-build-carries-what-it-declares-not-how-to-work-it-out.md) — The declared schema is worked out at build time and planned with at run time, by the one planner in @pikku/kysely/update
- [A time series reading occupies one row](a-time-series-reading-occupies-one-row.md) — The primary key holds the retry id, a second index holds the reading order, and ids are stored as octal digits so no collation can reorder them
- [A default or onUpdate is data, spelled per engine when it is bound](a-default-or-onupdate-is-data-spelled-per-engine.md) — default and onUpdate take now, uuid (default only), a literal or sql written once per engine; the engine is read from the database the statement is bound to, a missing key is an error naming the column and engine, and onUpdate is a Postgres function plus trigger or a SQLite trigger
- [A console role cannot take a system role's name](a-console-role-cannot-take-a-system-roles-name.md) — createRole refuses any name the store holds as a system role, and asks the pikkuRoles table rather than the declared list, so one name never answers to two roles
- [A credential with no user is one row per name](a-credential-with-no-user-is-one-row-per-name.md) — The database enforces one app-wide credential per name by indexing COALESCE(user_id, ''), and the service maps a missing user to IS NULL
- [A graph edge occupies one row](a-graph-edge-occupies-one-row.md) — Both directions share a primary key and a reverse index, and a bounded recursive query walks the scoped relation
- [Edge history is a change log, not interval rows](edge-history-is-a-change-log-not-interval-rows.md) — One row per change that writes never touch again, numbered per edge so concurrent writers collide on the primary key, chosen over closing and splitting bitemporal intervals
- [A lease is taken by one guarded UPDATE](a-lease-is-taken-by-one-guarded-update.md) — Acquire inserts the key's row already lapsed, takes it with a guarded UPDATE, and reads the row back, so new and existing keys take the same path on SQLite and Postgres
- [A virtual user's schedule starts disabled](a-virtual-users-schedule-starts-disabled.md) — A virtual-user schedule is written with enabled off unless the caller says otherwise, and only enabled rows come due, so unattended runs need an explicit enable
- [Classification-driven encryption happens in a Kysely plugin](classification-driven-encryption-happens-in-a-plugin.md) — The existing column classification manifest drives a transparent query plugin, rather than encrypting the whole database file or asking call sites to encrypt
- [Gateway defaults only seed missing aliases](gateway-defaults-only-seed-missing-aliases.md) — Replicas can start with different catalog versions while operators change assignments.
- [Grants reference declared scopes and users by foreign key](grants-reference-declared-scopes-and-users-by-foreign-key.md) — The scope tables tie role and user grants to pikkuScopes and to Better Auth's user table with foreign keys, so the database refuses a grant of an undeclared scope
- [KEKs are scoped by purpose as well as version](keks-are-scoped-by-purpose-as-well-as-version.md) — Rows carry a keyId, and the plugin resolves KEKs through a seam rather than holding one; v1 ships a single key, but scoping never becomes a migration
- [Leases are judged by the database's clock](leases-are-judged-by-the-database-clock.md) — A lease and a step lease are written and compared in SQL against the server's own clock, stored as epoch milliseconds, so no worker's clock decides who holds anything
- [The plugin is given a resolver, never a key](the-plugin-is-given-a-resolver-never-a-key.md) — Assembly order for classified columns — a plain Kysely handle, then a plugin that asks a `KEKResolver` per operation rather than being handed a key it holds for the life of the process
- [The secrets audit table is declared even when auditing is off](the-secrets-audit-table-is-declared-even-when-auditing-is-off.md) — secretsAudit is created by the secret migration unconditionally, because a migration cannot depend on runtime config and an unused table costs nothing
- [Workflows own the lease table too](workflows-own-the-lease-table-too.md) — `leaseSchema` is owned by `workflowService` as well as `leaseService`, because the engine takes the run lease without any function ever naming leaseService
- [Query spans record operation and table, SQL text is opt-in, parameters are never read](query-spans-record-operation-and-table-sql-text-opt-in-never-parameters.md) — A db span is a driver-wrapper span carrying the operation and first table; statement text is off by default and masked, parameters are never read, and a database error leaves only its class
- [A declared foreign key restricts unless it says otherwise](a-declared-foreign-key-restricts-unless-it-says-otherwise.md) — compileTables defaults onDelete to restrict; the framework schemas say cascade explicitly, and dialect mapping stays in the compiler, not the declaration
- [A declaration emits tables, then indexes, then extra statements](a-declaration-emits-tables-then-indexes-then-extra-statements.md) — compileTables has one statement order for every schema; porting the framework schemas rearranged three of them (agent, virtualUser, credential) and nothing else
- [The key ledger holds one active and one pending in slot columns](the-key-ledger-holds-one-active-and-one-pending-in-slot-columns.md) — pikku_key keeps one-active and one-pending per name and scope as unique indexes over two nullable slot columns, written once for every engine; the store keeps status, slots and retired_at together
- [Workflow storage is counted at write time](workflow-storage-is-counted-at-write-time.md) — A workflow summary's storage figure is a per-workflow, per-day counter the store adds to as payloads are written and subtracts from as runs are deleted, because the summary is polled and measuring the runs on each poll scans everything
- [Runtime status tables are a separate schema the trigger source store tolerates missing](runtime-status-tables-are-a-separate-schema-the-store-tolerates-missing.md) — pikku_listener_status and pikku_messaging_status are the runtime-status schema, owned by triggerSourceStore, and init records no status instead of throwing when they have not been migrated

<!-- /pikku:knowledge-index -->
