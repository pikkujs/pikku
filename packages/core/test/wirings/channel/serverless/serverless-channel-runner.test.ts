import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { addFunction } from '../../../../src/function/function-runner.js'
import { addError, PikkuError } from '../../../../src/errors/error-handler.js'
import {
  getSingletonServices,
  pikkuState,
  resetPikkuState,
} from '../../../../src/pikku-state.js'
import { formatTraceparent, type TraceContext } from '../../../../src/trace.js'
import { PikkuFetchHTTPRequest } from '../../../../src/wirings/http/pikku-fetch-http-request.js'
import { PikkuFetchHTTPResponse } from '../../../../src/wirings/http/pikku-fetch-http-response.js'
import { InMemorySessionStore } from '../../../../src/services/in-memory-session-store.js'
import { pikkuMiddleware } from '../../../../src/middleware/middleware-factories.js'
import { addHTTPMiddleware } from '../../../../src/wirings/http/http-runner.js'
import { httpRouter } from '../../../../src/wirings/http/routers/http-router.js'
import { wireChannel } from '../../../../src/wirings/channel/channel-runner.js'
import { InMemoryChannelStore } from '../../../../src/wirings/channel/in-memory-channel-store.js'
import { PikkuAbstractChannelHandler } from '../../../../src/wirings/channel/pikku-abstract-channel-handler.js'
import {
  runChannelConnect,
  runChannelDisconnect,
  runChannelMessage,
} from '../../../../src/wirings/channel/serverless/serverless-channel-runner.js'

class RecordingHandler extends PikkuAbstractChannelHandler {
  send() {}
  sendBinary() {}
}

const logger = { info() {}, warn() {}, error() {}, debug() {} }

describe('a serverless channel is one trace', () => {
  let store: InMemoryChannelStore
  let handlers: RecordingHandler[]
  let lifecycle: Array<{ hook: string; traceId?: string; parent?: string }>

  const params = () => ({
    channelId: 'ch-1',
    channelStore: store,
    channelHandlerFactory: (id: string, name: string, opening: unknown) => {
      const handler = new RecordingHandler(id, name, opening)
      handlers.push(handler)
      return handler
    },
  })

  const hook = (name: string) => ({
    auth: false,
    func: async (_services: unknown, _data: unknown, wire: any) => {
      lifecycle.push({
        hook: name,
        traceId: wire.traceId,
        parent: wire.trace?.parentSpanId,
      })
    },
  })

  beforeEach(() => {
    resetPikkuState()
    httpRouter.reset()
    store = new InMemoryChannelStore()
    handlers = []
    lifecycle = []
    pikkuState(null, 'package', 'singletonServices', { logger } as any)
    for (const name of ['connect', 'disconnect']) {
      pikkuState(null, 'function', 'meta')[name] = {
        pikkuFuncId: name,
        inputSchemaName: null,
        outputSchemaName: null,
        sessionless: true,
      } as any
      addFunction(name, hook(name) as any)
    }
    pikkuState(null, 'channel', 'meta', {
      test: {
        name: 'test',
        route: '/test-channel',
        connect: { pikkuFuncId: 'connect' },
        disconnect: { pikkuFuncId: 'disconnect' },
      },
    } as any)
    wireChannel({
      name: 'test',
      route: '/test-channel',
      auth: false,
      onConnect: hook('connect'),
      onDisconnect: hook('disconnect'),
    } as any)
    httpRouter.initialize()
  })

  const connect = () =>
    runChannelConnect({
      ...params(),
      route: '/test-channel',
      bubbleErrors: true,
    } as any)

  const openingRequest = () =>
    new PikkuFetchHTTPRequest(
      new Request('https://example.test/test-channel?room=shipping')
    )

  for (const withHook of [true, false]) {
    test(`upgrade resolves the user and loads the current stored session with onConnect=${withHook}`, async () => {
      if (!withHook)
        wireChannel({ name: 'test', route: '/test-channel', auth: false })
      const sessionStore = new InMemorySessionStore()
      pikkuState(null, 'package', 'singletonServices', {
        ...getSingletonServices(),
        sessionStore,
      })
      await sessionStore.set('alice', {
        userId: 'alice',
        label: 'account',
      } as any)
      const seen: (string | undefined)[] = []
      pikkuState(null, 'package', 'factories', {
        createWireServices: async (_services, { session }) => {
          seen.push((session as any)?.label)
          return {}
        },
      })
      let upgrades = 0
      addHTTPMiddleware('*', [
        pikkuMiddleware(
          async (_services, { setInitialSession, http }, next) => {
            assert.equal(http?.request?.path(), '/test-channel')
            upgrades++
            setInitialSession?.({ userId: 'alice', label: 'account' } as any)
            await next()
          }
        ),
      ])
      await runChannelConnect({
        ...params(),
        request: openingRequest(),
        route: '/test-channel',
        bubbleErrors: true,
      })
      assert.equal(store.getChannel('ch-1').pikkuUserId, 'alice')
      await runChannelMessage(params(), 'one')
      await sessionStore.set('alice', { userId: 'alice', label: 'new' } as any)
      await runChannelDisconnect(params())
      assert.equal(upgrades, 1)
      assert.deepEqual(seen, ['account', 'account', 'new'])
    })
  }

  const broader: Array<[string, object | undefined, object]> = [
    ['more scopes', { scopes: ['admin'] }, { scopes: ['read'] }],
    ['scopes the credential lacks', { scopes: ['read'] }, {}],
    ['write access', {}, { readonly: true }],
    ['another organization', { orgId: 'a' }, { orgId: 'b' }],
    ['no impersonation marker', {}, { impersonated: { by: 'root' } }],
    [
      'an application field',
      { role: 'admin' },
      { role: 'viewer', projectId: 'p1' },
    ],
    ['a set', { can: new Set(['pay']) }, { can: new Set(['read']) }],
    ['no limit', { limit: null }, {}],
    ['a nested field', { can: { pay: true } }, { can: { pay: false } }],
    [
      'refreshable scopes',
      { scopes: ['read'], scopesResolvedAt: 1 },
      { scopes: ['read'] },
    ],
    ['nothing stored yet', undefined, { scopes: ['read'] }],
  ]
  for (const [reason, stored, credential] of broader) {
    test(`messages never gain rights over the connecting credential: ${reason}`, async () => {
      wireChannel({ name: 'test', route: '/test-channel', auth: false })
      const sessionStore = new InMemorySessionStore()
      pikkuState(null, 'package', 'singletonServices', {
        ...getSingletonServices(),
        sessionStore,
      })
      if (stored) {
        await sessionStore.set('alice', { userId: 'alice', ...stored })
      }
      const seen: unknown[] = []
      pikkuState(null, 'package', 'factories', {
        createWireServices: async (_services, { session }) => {
          seen.push(session)
          return {}
        },
      })
      const session = { userId: 'alice', ...credential }
      addHTTPMiddleware('*', [
        pikkuMiddleware(async (_services, { setInitialSession }, next) => {
          setInitialSession?.(session)
          await next()
        }),
      ])
      await runChannelConnect({
        ...params(),
        request: openingRequest(),
        route: '/test-channel',
        bubbleErrors: true,
      })
      // Signing in elsewhere afterwards must not reach this socket either.
      await sessionStore.set('alice', { userId: 'alice', scopes: ['admin'] })
      await runChannelMessage(params(), 'one')
      assert.deepEqual(seen, [session, undefined])
    })
  }

  test('messages reload the same session whatever its field order or read time', async () => {
    const sessionStore = new InMemorySessionStore()
    pikkuState(null, 'package', 'singletonServices', {
      ...getSingletonServices(),
      sessionStore,
    })
    const stored = {
      userId: 'alice',
      scopes: ['b', 'a'],
      scopesResolvedAt: 1,
    }
    await sessionStore.set('alice', stored as any)
    addHTTPMiddleware('*', [
      pikkuMiddleware(async (_services, { setInitialSession }, next) => {
        setInitialSession?.({
          scopes: ['a', 'b'],
          scopesResolvedAt: 2,
          userId: 'alice',
        })
        await next()
      }),
    ])
    await runChannelConnect({
      ...params(),
      request: openingRequest(),
      route: '/test-channel',
      bubbleErrors: true,
    })
    assert.equal(store.getChannel('ch-1').pikkuUserId, 'alice')
  })

  test('a stopped upgrade preserves the response without registering a channel', async () => {
    addHTTPMiddleware('*', [
      pikkuMiddleware(async (_services, { http }) => {
        http?.response?.status(429).json({ retry: true })
      }),
    ])
    const response = new PikkuFetchHTTPResponse()
    await runChannelConnect({
      ...params(),
      request: openingRequest(),
      response,
      route: '/test-channel',
    })
    assert.equal(response.statusCode, 429)
    assert.deepEqual(await response.toResponse().json(), { retry: true })
    assert.equal(handlers.length, 0)
    assert.throws(() => store.getChannel('ch-1'), /Channel not found/)
  })

  test('a stopped upgrade signals a rejection to providers which catch errors', async () => {
    addHTTPMiddleware('*', [pikkuMiddleware(async () => {})])
    await assert.rejects(
      runChannelConnect({
        ...params(),
        request: openingRequest(),
        route: '/test-channel',
        bubbleErrors: true,
      }),
      /upgrade/
    )
    assert.equal(handlers.length, 0)
  })

  test('connect uses the validated opening data on the first frame and on resume', async () => {
    const response = new PikkuFetchHTTPResponse()
    await runChannelConnect({
      ...params(),
      request: openingRequest(),
      response,
      route: '/test-channel',
      bubbleErrors: true,
    })
    assert.equal(response.toResponse().status, 200)
    await runChannelMessage(params(), 'one')
    await runChannelDisconnect(params())
    assert.equal(handlers.length, 3)
    for (const handler of handlers) {
      assert.deepEqual(handler.getChannel().openingData, { room: 'shipping' })
    }
  })

  const failWireSetup = () => {
    pikkuState(null, 'package', 'factories', {
      createWireServices: async () => {
        throw new Error('wire setup failed')
      },
    })
  }

  test('connect rolls back the registration before propagating a setup error', async () => {
    failWireSetup()
    await assert.rejects(connect(), /wire setup failed/)
    assert.throws(() => store.getChannel('ch-1'), /Channel not found/)
  })

  test('a rejected duplicate leaves the live channel in place', async () => {
    await connect()
    const live = store.getChannel('ch-1')
    await assert.rejects(connect(), /already active/)
    assert.deepEqual(store.getChannel('ch-1'), live)
  })

  test('connect writes a failed handshake to the provider response when errors do not bubble', async () => {
    const response = new PikkuFetchHTTPResponse()
    failWireSetup()
    await runChannelConnect({
      ...params(),
      request: openingRequest(),
      response,
      route: '/test-channel',
    })
    assert.equal(response.toResponse().status, 500)
    assert.throws(() => store.getChannel('ch-1'), /Channel not found/)
  })

  test('disconnect removes the channel if creating wire services fails', async () => {
    await connect()
    failWireSetup()
    await assert.rejects(runChannelDisconnect(params()), /wire setup failed/)
    assert.throws(() => store.getChannel('ch-1'), /Channel not found/)
  })

  test('disconnect releases wire services even when removal fails', async () => {
    await connect()
    let closed = 0
    pikkuState(null, 'package', 'factories', {
      createWireServices: async () => ({
        tracked: {
          close: () => {
            closed += 1
          },
        },
      }),
    })
    store.removeChannels = () => {
      throw new Error('remove failed')
    }
    await assert.rejects(runChannelDisconnect(params()), /remove failed/)
    assert.equal(closed, 1)
  })

  test('connect stores the trace it opened', async () => {
    await connect()
    assert.equal(
      store.getChannel('ch-1').traceparent,
      formatTraceparent(handlers[0]!.trace as TraceContext)
    )
  })

  test('every frame is back on the connection span', async () => {
    await connect()
    const opened = handlers[0]!.trace!

    await runChannelMessage(params(), 'one')
    await runChannelMessage(params(), 'two')

    assert.equal(handlers.length, 3)
    for (const frame of handlers.slice(1)) {
      assert.equal(frame.trace?.traceId, opened.traceId)
      assert.equal(frame.trace?.spanId, opened.spanId)
      assert.equal(frame.trace?.sampled, opened.sampled)
    }
  })

  test('the lifecycle hooks are spans of the connection', async () => {
    await connect()
    const opened = handlers[0]!.trace!

    await runChannelDisconnect(params())

    assert.deepEqual(
      lifecycle.map(({ hook }) => hook),
      ['connect', 'disconnect']
    )
    for (const span of lifecycle) {
      assert.equal(span.traceId, opened.traceId)
      assert.equal(span.parent, opened.spanId)
    }
  })

  test('a channel stored without a trace gets a new one per frame', async () => {
    store.addChannel({ channelId: 'ch-1', channelName: 'test' })

    await runChannelMessage(params(), 'one')
    await runChannelMessage(params(), 'two')

    assert.match(handlers[0]!.trace!.traceId, /^[0-9a-f]{32}$/)
    assert.notEqual(handlers[0]!.trace!.traceId, handlers[1]!.trace!.traceId)
  })

  test('a corrupt stored trace is not continued', async () => {
    store.addChannel({
      channelId: 'ch-1',
      channelName: 'test',
      traceparent: 'not-a-traceparent',
    })

    await runChannelMessage(params(), 'one')

    assert.match(handlers[0]!.trace!.traceId, /^[0-9a-f]{32}$/)
  })
})

describe('a serverless channel reports a failed message like the local runner', () => {
  class Unregistered extends Error {}
  class Registered extends PikkuError {}
  addError(Registered, {
    status: 400,
    message: 'Safe to show the caller',
  })

  const fail = (error: Error) => {
    resetPikkuState()
    httpRouter.reset()
    const store = new InMemoryChannelStore()
    store.addChannel({ channelId: 'ch-1', channelName: 'test' })
    pikkuState(null, 'package', 'singletonServices', { logger } as any)
    pikkuState(null, 'function', 'meta').boom = {
      pikkuFuncId: 'boom',
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    } as any
    const func = async () => {
      throw error
    }
    addFunction('boom', func as any)
    pikkuState(null, 'channel', 'meta', {
      test: {
        name: 'test',
        route: '/test-channel',
        message: { pikkuFuncId: 'boom' },
      },
    } as any)
    wireChannel({
      name: 'test',
      route: '/test-channel',
      auth: false,
      onMessage: { auth: false, func },
    } as any)
    httpRouter.initialize()
    return runChannelMessage(
      {
        channelId: 'ch-1',
        channelStore: store,
        channelHandlerFactory: (id: string, name: string, opening: unknown) =>
          new RecordingHandler(id, name, opening),
      },
      'x'
    ) as Promise<{ error?: string; errorName?: string; errorId?: string }>
  }

  const inEnv = async <T>(env: string, run: () => Promise<T>) => {
    const before = process.env.NODE_ENV
    process.env.NODE_ENV = env
    try {
      return await run()
    } finally {
      if (before === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = before
    }
  }

  test('production hides an unregistered error', async () => {
    const reply = await inEnv('production', () =>
      fail(new Unregistered('connection string postgres://secret'))
    )
    assert.equal(reply.error, 'Internal server error')
    assert.equal(reply.errorName, undefined)
    assert.ok(reply.errorId)
    assert.ok(!JSON.stringify(reply).includes('secret'))
  })

  test('production sends a registered error message', async () => {
    const reply = await inEnv('production', () => fail(new Registered()))
    assert.equal(reply.error, 'Safe to show the caller')
  })

  test('development shows the message and name', async () => {
    const reply = await inEnv('development', () =>
      fail(new Unregistered('detail for the developer'))
    )
    assert.equal(reply.error, 'detail for the developer')
    assert.equal(reply.errorName, 'Unregistered')
  })
})
