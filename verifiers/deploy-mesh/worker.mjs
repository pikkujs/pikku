// Serves one built unit over HTTP, as a process of its own.
// argv: <bundle> [<binding> <origin of the unit it is bound to>]
import { pathToFileURL } from 'node:url'

const [bundle, binding, origin] = process.argv.slice(2)
const env = {
  PIKKU_MESH_SECRET: 'deploy-mesh-verifier-mesh-secret-long-enough',
  JWT_KEY: 'deploy-mesh-verifier-signing-key-long-enough',
}
if (binding) {
  env[binding] = {
    fetch: (request) =>
      fetch(new Request(origin + new URL(request.url).pathname, request)),
  }
}
const ctx = { waitUntil() {}, passThroughOnException() {} }
const Worker = (await import(pathToFileURL(bundle).href)).default
// The stubbed WorkerEntrypoint keeps no arguments, so set what it would.
const worker = new Worker(ctx, env)
worker.ctx = ctx
worker.env = env
const server = Bun.serve({ port: 0, fetch: (request) => worker.fetch(request) })
console.log(`URL ${server.url.origin}`)
