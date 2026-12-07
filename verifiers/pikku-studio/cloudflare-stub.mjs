// Preloaded so a built worker can be imported outside Cloudflare.
import { plugin } from 'bun'

plugin({
  name: 'cloudflare-workers-stub',
  setup(build) {
    build.module('cloudflare:workers', () => ({
      loader: 'object',
      exports: {
        DurableObject: class {},
        WorkerEntrypoint: class {},
        WorkflowEntrypoint: class {},
        env: {},
        waitUntil: () => {},
      },
    }))
  },
})
