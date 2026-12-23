---
'@pikku/core': patch
'@pikku/redis': patch
'@pikku/queue-nats': patch
'@pikku/cli': patch
'@pikku/kysely-postgres': patch
'@pikku/deploy-standalone': patch
'@pikku/skills': patch
---

Replace the event hub relay registry and per-topic maps with one optional host `clusterRelay` shared by rooms and application subscriptions. Return a `PgClusterRelay`, `RedisClusterRelay` or `NatsClusterRelay` from the singleton factory to forward live updates across nodes. Remove old relay registrations. Addons retain the application publisher and cannot receive the host relay through service injection.
