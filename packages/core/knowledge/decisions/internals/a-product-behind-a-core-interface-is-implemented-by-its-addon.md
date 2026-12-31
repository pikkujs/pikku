---
type: decision
title: A product behind a core interface is implemented by its addon
description: Core keeps the interfaces, the local defaults, the queues and storage on Postgres, SQLite and Redis; what connects an interface to one product ships in that product's addon
tags: core, addons, services
---

# A product behind a core interface is implemented by its addon

`S3Content` lives in `@pikku/addon-aws-s3`, not in a Pikku package. The same goes
for any class that connects a core interface (`ContentService`, `CacheService`,
`EmailService`, `AnalyticsService`, …) to one product.

A product then has one client, one set of docs and one place for fixes. S3 had
two clients, one in `@pikku/aws-services` and one in its addon, each with faults
the other did not have.

An addon that fills a `CoreSingletonServices` key exports `./platform-services`,
so an app picks it with `--platform-services` and no code.

What stays in this repository:

- the interfaces and the local defaults
- the queues, and Pikku's own storage on Postgres, SQLite and Redis
  (`@pikku/kysely`, `@pikku/redis`). They change together with core
- the runtimes and deploy adapters, with what only makes sense on that platform
  (`SQSQueueService` and `AWSSecrets` in `@pikku/lambda`)

Storage on any other database is an addon as well: `@pikku/addon-mongodb` keeps
workflows, agent runs and sessions. It lives in another repository, so a change
to a storage interface here reaches it only when the addon updates. It runs the
shared tests in `@pikku/test`, which is how it finds out.
