import { test, describe, before } from 'node:test'
import assert from 'node:assert/strict'
import { defineQueueIdentityTransportTests } from '@pikku/test'
import { CloudflareQueueService } from '../src/cloudflare-queue-service.js'
import { constantTimeEqual } from '../src/dispatch-auth.js'
import { createAnalyticsSinks } from '@pikku/core/analytics'
import { pikkuState } from '@pikku/core/state'
// Type-only, so it is erased before runtime and does not load the module ahead
// of the `cloudflare:workers` stub registered below.
import type { createCloudflareHandler as CreateCloudflareHandler } from '../src/handler-factories.js'

class WorkerEntrypointStub {
  constructor(
    readonly ctx: unknown,
    readonly env: unknown
  ) {}
}

// `cloudflare:workers` only exists inside the workerd runtime. The handler
// factories import `WorkerEntrypoint` from it at module scope, so stub the
// specifier before the module graph is loaded to exercise the real fetch()
// routing outside workerd. Each runtime offers its own way in: bun through
// `mock.module`, node through a module hook.
if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
  const { mock } = await import('bun:test')
  await mock.module('cloudflare:workers', () => ({
    WorkerEntrypoint: WorkerEntrypointStub,
  }))
} else {
  const { registerHooks } = await import('node:module')
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'cloudflare:workers') {
        return {
          url: 'data:text/javascript,export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env } }',
          shortCircuit: true,
        }
      }
      return nextResolve(specifier, context)
    },
  })
}

type CreateHandler = typeof CreateCloudflareHandler

let createCloudflareHandler: CreateHandler

const factories = {
  createConfig: async () => ({}),
  createSingletonServices: async () =>
    ({
      logger: {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
      },
    }) as any,
}

const dispatchRequest = async (
  env: Record<string, unknown>,
  pathname: string,
  headers: Record<string, string> = {}
) => {
  const Handler = createCloudflareHandler(factories, ['queue', 'scheduled'])
  const handler = new Handler({} as any, env as any)
  return handler.fetch(
    new Request(`https://unit.example.com${pathname}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({
        queueName: 'no-such-queue',
        data: {},
        taskName: 'no-such-task',
      }),
    })
  )
}

describe('constantTimeEqual', () => {
  test('matches identical values', async () => {
    assert.equal(
      await constantTimeEqual('correct-horse', 'correct-horse'),
      true
    )
  })

  test('matches empty values', async () => {
    assert.equal(await constantTimeEqual('', ''), true)
  })

  test('rejects values differing in a single byte', async () => {
    assert.equal(
      await constantTimeEqual('correct-horse', 'correct-horsE'),
      false
    )
  })

  test('rejects values differing only in length', async () => {
    assert.equal(
      await constantTimeEqual('correct-horse', 'correct-horse '),
      false
    )
  })

  test('rejects a prefix of the expected value', async () => {
    assert.equal(await constantTimeEqual('correct', 'correct-horse'), false)
  })

  test('handles multi-byte characters', async () => {
    assert.equal(await constantTimeEqual('sécret-🔐', 'sécret-🔐'), true)
    assert.equal(await constantTimeEqual('sécret-🔐', 'secret-🔐'), false)
  })
})

describe('cloudflare dispatch routes', () => {
  before(async () => {
    ;({ createCloudflareHandler } = await import('../src/handler-factories.js'))
  })

  // Status the route reports once past auth for a job/task that has no
  // generated meta — proof the request reached the handler body.
  const unknownJobStatus = {
    '/__pikku/queue-job': 422,
    '/__pikku/scheduler-job': 503,
  }

  for (const [pathname, pastAuthStatus] of Object.entries(unknownJobStatus)) {
    describe(pathname, () => {
      test('rejects when no dispatch secret is configured', async () => {
        const response = await dispatchRequest({}, pathname)
        assert.equal(response.status, 401)
      })

      test('rejects when the dispatch secret is configured but absent', async () => {
        const response = await dispatchRequest(
          { PIKKU_DISPATCH_SECRET: 'correct-horse' },
          pathname
        )
        assert.equal(response.status, 401)
      })

      test('rejects a wrong dispatch secret', async () => {
        const response = await dispatchRequest(
          { PIKKU_DISPATCH_SECRET: 'correct-horse' },
          pathname,
          { 'x-pikku-dispatch': 'battery-staple' }
        )
        assert.equal(response.status, 401)
      })

      test('rejects a dispatch secret of the wrong length', async () => {
        const response = await dispatchRequest(
          { PIKKU_DISPATCH_SECRET: 'correct-horse' },
          pathname,
          { 'x-pikku-dispatch': 'correct-horse-battery' }
        )
        assert.equal(response.status, 401)
      })

      test('reveals nothing about why the request was rejected', async () => {
        const response = await dispatchRequest({}, pathname)
        const body = await response.text()
        assert.equal(body.includes('PIKKU_DISPATCH_SECRET'), false)
        assert.equal(/unset|missing|mismatch/i.test(body), false)
      })

      test('proceeds past auth with the correct dispatch secret', async () => {
        const response = await dispatchRequest(
          { PIKKU_DISPATCH_SECRET: 'correct-horse' },
          pathname,
          { 'x-pikku-dispatch': 'correct-horse' }
        )
        assert.equal(response.status, pastAuthStatus)
      })
    })
  }
})

describe('cloudflare queue-job outcomes', () => {
  const deliver = async (queueName: string, func: any) => {
    const { wireQueueWorker } = await import('@pikku/core/queue')
    const funcId = `queue_${queueName}`
    pikkuState(null, 'queue', 'meta')[queueName] = {
      pikkuFuncId: funcId,
      name: queueName,
    } as any
    pikkuState(null, 'function', 'meta')[funcId] = {
      pikkuFuncId: funcId,
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    } as any
    wireQueueWorker({ name: queueName, func: { func, auth: false } } as any)
    const Handler = createCloudflareHandler(
      {
        createConfig: async () => ({}),
        createSingletonServices: async () =>
          ({
            logger: {
              info: () => {},
              warn: () => {},
              error: () => {},
              debug: () => {},
            },
          }) as any,
      },
      ['queue']
    )
    return new Handler(
      {} as any,
      { PIKKU_DISPATCH_SECRET: 'dispatch-secret' } as any
    ).fetch(
      new Request('https://unit.example.com/__pikku/queue-job', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-pikku-dispatch': 'dispatch-secret',
        },
        body: JSON.stringify({ queueName, data: {}, jobId: 'j1' }),
      })
    )
  }

  test('a discarded job is acknowledged without a retry', async () => {
    const response = await deliver(
      'discarded-job',
      async (_services: any, _data: any, wire: any) => {
        await wire.queue.discard('run settled')
      }
    )
    assert.equal(response.status, 422)
  })

  test('a discard in a native queue batch acks the message and the rest still run', async () => {
    const { wireQueueWorker } = await import('@pikku/core/queue')
    const queueName = 'batch-job'
    const seen: unknown[] = []
    pikkuState(null, 'queue', 'meta')[queueName] = {
      pikkuFuncId: `queue_${queueName}`,
      name: queueName,
    } as any
    pikkuState(null, 'function', 'meta')[`queue_${queueName}`] = {
      pikkuFuncId: `queue_${queueName}`,
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    } as any
    wireQueueWorker({
      name: queueName,
      func: {
        func: async (_s: any, data: any, wire: any) => {
          if (data.discard) await wire.queue.discard('settled')
          seen.push(data.id)
        },
        auth: false,
      },
    } as any)
    const Handler = createCloudflareHandler(
      {
        createConfig: async () => ({}),
        createSingletonServices: async () =>
          ({
            logger: {
              info: () => {},
              warn: () => {},
              error: () => {},
              debug: () => {},
            },
          }) as any,
      },
      ['queue']
    )
    await new Handler({} as any, {} as any).queue({
      queue: queueName,
      messages: [
        { id: 'm1', body: { discard: true, id: 1 } },
        { id: 'm2', body: { id: 2 } },
      ],
    })
    assert.deepEqual(seen, [2])
  })

  test('an ordinary failure is retried', async () => {
    const response = await deliver('failing-job', async () => {
      throw new Error('boom')
    })
    assert.equal(response.status, 503)
  })
})

const { createCloudflareQueueHandler, createCloudflareHandler: createHandler } =
  await import('../src/handler-factories.js')

const QUEUE = 'identity-transport'

defineQueueIdentityTransportTests('cloudflare queues', (services) => {
  const sent: unknown[] = []
  const env = {
    IDENTITY_TRANSPORT: {
      send: async (message: unknown) => {
        sent.push(JSON.parse(JSON.stringify(message)))
      },
    },
  }
  const queueFactories = {
    createConfig: async () => ({}),
    createSingletonServices: async () => services,
  }
  const Consumer = createCloudflareQueueHandler(queueFactories)
  return {
    queueService: new CloudflareQueueService(env),
    deliver: async () => {
      for (const body of sent.splice(0)) {
        await new Consumer({} as any, env as any).queue({
          queue: QUEUE,
          messages: [{ id: 'm1', body }],
        })
      }
    },
  }
})

// A dispatcher delivers over HTTP, so a claim arrives in the request body.
defineQueueIdentityTransportTests('cloudflare dispatched jobs', (services) => {
  const sent: any[] = []
  const env = {
    PIKKU_DISPATCH_SECRET: 'dispatch-secret',
    IDENTITY_TRANSPORT: {
      send: async (message: unknown) => {
        sent.push(JSON.parse(JSON.stringify(message)))
      },
    },
  }
  const Handler = createHandler(
    {
      createConfig: async () => ({}),
      createSingletonServices: async () => services,
    },
    ['queue', 'scheduled']
  )
  return {
    queueService: new CloudflareQueueService(env),
    deliver: async () => {
      for (const { queueName, data, pikkuUserId, traceparent } of sent.splice(
        0
      )) {
        const response = await new Handler({} as any, env as any).fetch(
          new Request('https://unit.example.com/__pikku/queue-job', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-pikku-dispatch': 'dispatch-secret',
            },
            body: JSON.stringify({
              queueName,
              data,
              pikkuUserId,
              traceparent,
            }),
          })
        )
        if (response.status !== 204) {
          throw new Error(`dispatch answered ${response.status}`)
        }
      }
    },
  }
})

describe('setupServices and the declared analytics events', () => {
  const servicesWith = (names: string[] | null) => {
    pikkuState(
      null,
      'analytics',
      'meta',
      names
        ? Object.fromEntries(names.map((name) => [name, { name }]))
        : (null as never)
    )
    const analyticsSinks = createAnalyticsSinks()
    analyticsSinks.add({ write: async () => {} }, { page_viewed: true })
    return {
      createConfig: async () => ({}),
      createSingletonServices: async () => ({ analyticsSinks }) as any,
    }
  }

  test('builds the services when the bootstrap registered the events', async () => {
    const { setupServices } = await import('../src/handler-factories.js')
    const services = await setupServices(
      {} as any,
      servicesWith(['page_viewed'])
    )
    assert.ok(services.analyticsSinks)
  })

  test('refuses a worker whose sinks have no declared event to receive', async () => {
    const { setupServices } = await import('../src/handler-factories.js')
    await assert.rejects(
      setupServices({} as any, servicesWith([])),
      /declares no analytics events/
    )
  })
})

describe('setupServices and the platform services', () => {
  const run = async (platform: Record<string, unknown>) => {
    const { setupServices } = await import('../src/handler-factories.js')
    const seen: any = {}
    await setupServices({ NAME: 'from-env' } as any, {
      createPlatformServices: async () => platform as any,
      createConfig: async (variables: any) => {
        seen.config = variables
        return {}
      },
      createSingletonServices: async (_config: any, existing: any) => {
        seen.existing = existing
        return {} as any
      },
    })
    return seen
  }

  test('the config and the app get the variables and secrets the platform provides', async () => {
    const variables = { own: 'variables' }
    const secrets = { own: 'secrets' }
    const seen = await run({ variables, secrets })
    assert.equal(seen.config, variables)
    assert.equal(seen.existing.variables, variables)
    assert.equal(seen.existing.secrets, secrets)
  })

  test('without platform ones, both read the environment', async () => {
    const seen = await run({})
    assert.equal(await seen.config.get('NAME'), 'from-env')
    assert.equal(seen.existing.variables, seen.config)
    assert.equal(await seen.existing.secrets.hasSecret('NAME'), true)
  })
})
