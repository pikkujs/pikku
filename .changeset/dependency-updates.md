---
'@pikku/addon-altcha': patch
'@pikku/assistant-ui': patch
'@pikku/azure-functions': patch
'@pikku/better-auth': patch
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/deploy': patch
'@pikku/express-middleware': patch
'@pikku/fastify-plugin': patch
'@pikku/gateway-slack': patch
'@pikku/jose': patch
'@pikku/kysely': patch
'@pikku/kysely-bun-sqlite': patch
'@pikku/kysely-mysql': patch
'@pikku/kysely-node-sqlite': patch
'@pikku/kysely-postgres': patch
'@pikku/kysely-sqlite': patch
'@pikku/modelcontextprotocol': patch
'@pikku/mongodb': patch
'@pikku/next': patch
'@pikku/queue-bullmq': patch
'@pikku/queue-nats': patch
'@pikku/queue-pg-boss': patch
'@pikku/redis': patch
'@pikku/schedule': patch
'@pikku/schema-cfworker': patch
'@pikku/tanstack-start': patch
'@pikku/uws': patch
'@pikku/uws-handler': patch
'@pikku/websocket': patch
'@pikku/workflow-graph': patch
'@pikku/ws': patch
'create-pikku': patch
---

Update dependencies to their latest versions. The packages that use better-auth now require 1.7.29 or newer. `pikku validate` reports an error for a project on an older better-auth. `pikku db` no longer wraps the database it hands the auth factory to silence Better Auth's schema check, which 1.7.29 runs on first use.
