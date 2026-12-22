# Fastify

For an explicit Fastify integration use the `fastify` or `fastify-plugin` recipe.

The config extends `CoreConfig` with `port`, `hostname` and an optional
`healthCheckPath`. `app: FastifyInstance` is exposed for direct access.

`enableCors` exists on the class but **throws `Method not implemented.`** —
unlike the Express server. Register `@fastify/cors` on `app` yourself before
`init()`.

Unlike the Express server, the health check is registered by `init()`, not the
constructor, so nothing answers before `init` runs. `init` also passes
`logRoutes: true` and `loadSchemas: true`, which your `httpOptions` can override.
The Fastify instance is constructed with no options; reach for the plugin package
if you need `Fastify({ … })` of your own.

## Plugin (existing Fastify app)

Every option other than `logger` is optional, and the rest of the `pikku` object
is `RunHTTPWiringOptions` passed straight through.

The plugin registers a catch-all `fastify.all('/*')`, so mount it on a
[Fastify prefix](https://fastify.dev/docs/latest/Reference/Plugins/) if the app
has routes of its own to keep.

Fastify buffers the body itself, so its `bodyLimit` is where an oversized request
is stopped. `maxBodySize` sets it — and left unset, Fastify's stricter 1MB default
stands rather than being loosened to Pikku's 10MB fallback.
