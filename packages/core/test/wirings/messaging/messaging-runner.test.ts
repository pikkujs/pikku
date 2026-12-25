import { test, describe, beforeEach } from 'node:test'
import * as assert from 'assert'
import {
  wireMessaging,
  createListenerMessageHandler,
} from '../../../src/wirings/messaging/messaging-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { httpRouter } from '../../../src/wirings/http/routers/http-router.js'
import { fetch } from '../../../src/wirings/http/http-runner.js'
import type {
  MessagingAdapter,
  InboundMessage,
  OutboundMessage,
} from '../../../src/wirings/messaging/messaging.types.js'
import {
  createMessaging,
  createTextProvider,
} from '../../../src/wirings/messaging/index.js'
import type { CorePikkuMiddleware } from '../../../src/middleware/middleware.types.js'
const createMockAdapter = (
  opts: {
    name?: string
    parseResult?: InboundMessage | null
    verifyResult?: { verified: true; response: unknown } | { verified: false }
  } = {}
): MessagingAdapter & {
  sentMessages: Array<{ senderId: string; message: OutboundMessage }>
  simulateMessage: (data: unknown) => Promise<void>
} => {
  const sentMessages: Array<{
    senderId: string
    message: OutboundMessage
  }> = []

  let onMessage: ((data: unknown) => Promise<void>) | undefined

  return {
    name: opts.name ?? 'mock',
    sentMessages,
    parse(data: unknown): InboundMessage | null {
      if (opts.parseResult !== undefined) return opts.parseResult
      const d = data as Record<string, any>
      if (!d?.text) return null
      return {
        senderId: d.senderId ?? 'sender-1',
        text: d.text,
        raw: data,
      }
    },
    send: async (senderId, message) => {
      sentMessages.push({ senderId, message })
    },
    init: async (cb) => {
      onMessage = cb
    },
    close: async () => {
      onMessage = undefined
    },
    async simulateMessage(data: unknown) {
      if (onMessage) await onMessage(data)
    },
    ...(opts.verifyResult
      ? {
          verifyWebhook: () => opts.verifyResult!,
        }
      : {}),
  }
}

const setupState = () => {
  resetPikkuState()
  httpRouter.reset()

  const singletonServices = {
    config: {},
    logger: {
      info: () => {},
      warn: () => {},
      error: () => {},
    },
    variables: {},
    secrets: {},
  }

  pikkuState(null, 'package', 'singletonServices', singletonServices as any)
  pikkuState(null, 'package', 'factories', {
    createWireServices: async () => ({}),
  } as any)
}

// Mirrors what the inspector compiles for a wireMessaging call.
const seedCompiledMeta = () => {
  const httpMeta = pikkuState(null, 'http', 'meta') as any
  const funcMeta = pikkuState(null, 'function', 'meta') as any
  for (const config of pikkuState(null, 'messaging', 'wirings').values()) {
    if (config.type !== 'webhook' || !config.route) continue
    for (const [method, funcId] of [
      ['post', `messaging__${config.name}__post`],
      ['get', `messaging__${config.name}__verify`],
    ] as const) {
      httpMeta[method][config.route] = {
        pikkuFuncId: funcId,
        route: config.route,
        method,
      }
      funcMeta[funcId] = {
        pikkuFuncId: funcId,
        inputSchemaName: null,
        outputSchemaName: null,
        sessionless: true,
      }
    }
  }
}

describe('wireMessaging', () => {
  beforeEach(() => {
    setupState()
  })

  test('outbound wiring reaches an early registry and refuses duplicate names', async () => {
    const registry = createMessaging()
    const adapter = createTextProvider({
      destination: (value) => String(value),
      async send({ to, text }) {
        return { reference: `${to}:${text}` }
      },
    })
    const direct = wireMessaging({ name: 'alerts', adapter })
    assert.deepEqual(await direct.send({ to: 'ops', text: 'ready' }), {
      reference: 'ops:ready',
    })
    assert.equal(registry.catalog().providers.get('alerts'), direct)
    assert.equal(registry.catalog().providers.size, 1)
    assert.throws(
      () => wireMessaging({ name: 'alerts', adapter }),
      /Duplicate messaging/
    )
    assert.equal('add' in registry, false)
    assert.equal('alerts' in registry, false)
    for (const name of [
      'send',
      'catalog',
      'idempotent',
      'then',
      'constructor',
    ]) {
      assert.throws(
        () => wireMessaging({ name, adapter }),
        /reserved messaging provider/i
      )
    }
    assert.equal(pikkuState(null, 'messaging', 'providers').size, 1)
    const snapshot = registry.catalog()
    resetPikkuState()
    assert.equal(registry.catalog().providers.size, 0)
    assert.equal(snapshot.providers.get('alerts'), direct)
    assert.equal(pikkuState(null, 'messaging', 'wirings').size, 0)
  })

  test('explicit and returned replies carry conversation context alongside managed delivery', async () => {
    const inbound = {
      senderId: 'U1',
      text: 'hello',
      raw: {},
      metadata: { thread: 'thread-1' },
    }
    const adapter = createMockAdapter({ parseResult: inbound })
    const replies: unknown[] = []
    adapter.send = async (_, message, context) => {
      replies.push([message.text, context])
    }
    const provider = createTextProvider({
      destination: (value) => String(value),
      async send({ to }) {
        return { reference: to }
      },
    })
    const direct = wireMessaging({
      name: 'chat',
      type: 'webhook',
      route: '/chat',
      adapter,
      provider,
      func: {
        func: async (_services, _data, wire) => {
          await wire.messaging.reply({ text: 'first' })
          return { text: 'second' }
        },
      },
    })
    assert.equal(createMessaging().catalog().providers.get('chat'), direct)
    seedCompiledMeta()
    httpRouter.initialize()
    const response = await fetch(
      new Request('http://localhost/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    )
    assert.equal(response.status, 200)
    assert.deepEqual(replies, [
      ['first', inbound],
      ['second', inbound],
    ])
  })

  describe('type: webhook', () => {
    test('registers POST route and processes messages', async () => {
      const adapter = createMockAdapter()
      const funcCalls: any[] = []

      wireMessaging({
        name: 'test-webhook',
        type: 'webhook',
        route: '/webhooks/test',
        adapter,
        func: {
          func: async (_services: any, data: any, wire: any) => {
            funcCalls.push({ data, messaging: wire.messaging })
            return { text: 'reply' }
          },
        },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      const request = new Request('http://localhost/webhooks/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderId: 'user-1', text: 'hello' }),
      })

      const response = await fetch(request)
      assert.equal(response.status, 200)

      assert.equal(funcCalls.length, 1)
      assert.equal(funcCalls[0].data.senderId, 'user-1')
      assert.equal(funcCalls[0].data.text, 'hello')

      assert.equal(funcCalls[0].messaging.name, 'test-webhook')
      assert.equal(funcCalls[0].messaging.senderId, 'user-1')
      assert.equal(funcCalls[0].messaging.platform, 'mock')
      assert.equal(typeof funcCalls[0].messaging.reply, 'function')

      assert.equal(adapter.sentMessages.length, 1)
      assert.equal(adapter.sentMessages[0].senderId, 'user-1')
      assert.equal(adapter.sentMessages[0].message.text, 'reply')
    })

    test('adapter factory resolves lazily from services and is cached', async () => {
      const adapter = createMockAdapter({ name: 'factory-mock' })
      const factoryCalls: any[] = []

      wireMessaging({
        name: 'test-factory',
        type: 'webhook',
        route: '/webhooks/factory',
        adapter: (services: any) => {
          factoryCalls.push(services)
          return adapter
        },
        func: {
          func: async () => ({ text: 'pong' }),
        },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      assert.equal(factoryCalls.length, 0)

      const makeRequest = () =>
        fetch(
          new Request('http://localhost/webhooks/factory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ senderId: 'user-9', text: 'ping' }),
          })
        )

      const first = await makeRequest()
      assert.equal(first.status, 200)
      const second = await makeRequest()
      assert.equal(second.status, 200)

      assert.equal(factoryCalls.length, 1)
      assert.equal(typeof factoryCalls[0].logger.info, 'function')

      assert.equal(adapter.sentMessages.length, 2)
      assert.equal(adapter.sentMessages[0].message.text, 'pong')
    })

    test('factory adapter registers GET verify route unconditionally', async () => {
      const adapter = createMockAdapter({
        verifyResult: { verified: true, response: { challenge: 'abc' } },
      })

      wireMessaging({
        name: 'test-factory-verify',
        type: 'webhook',
        route: '/webhooks/factory-verify',
        adapter: async () => adapter,
        func: { func: async () => {} },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      const response = await fetch(
        new Request('http://localhost/webhooks/factory-verify?token=x', {
          method: 'GET',
        })
      )
      assert.equal(response.status, 200)
      const body = await response.json()
      assert.deepEqual(body, { challenge: 'abc' })
    })

    test('returns 200 OK for ignored events (adapter returns null)', async () => {
      const adapter = createMockAdapter({ parseResult: null })
      const funcCalls: any[] = []

      wireMessaging({
        name: 'test-ignore',
        type: 'webhook',
        route: '/webhooks/ignore',
        adapter,
        func: {
          func: async () => {
            funcCalls.push(true)
          },
        },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      const request = new Request('http://localhost/webhooks/ignore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'delivery_receipt' }),
      })

      const response = await fetch(request)
      assert.equal(response.status, 200)

      assert.equal(funcCalls.length, 0)
    })

    test('runs middleware before func with wire.messaging available', async () => {
      const adapter = createMockAdapter()
      const middlewareCalls: any[] = []

      const testMiddleware: CorePikkuMiddleware = async (
        _services,
        wire,
        next
      ) => {
        middlewareCalls.push({
          messaging: wire.messaging,
          hasSession: !!wire.session,
        })
        await wire.setSession?.({ userId: 'resolved-user' } as any)
        await next()
      }

      wireMessaging({
        name: 'test-middleware',
        type: 'webhook',
        route: '/webhooks/mw',
        adapter,
        middleware: [testMiddleware],
        func: {
          func: async (_services: any, _data: any, wire: any) => {
            return { text: `hello ${wire.session?.userId ?? 'unknown'}` }
          },
        },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      const request = new Request('http://localhost/webhooks/mw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderId: 'user-2', text: 'hi' }),
      })

      await fetch(request)

      assert.equal(middlewareCalls.length, 1)
      assert.equal(middlewareCalls[0].messaging.senderId, 'user-2')
      assert.equal(middlewareCalls[0].messaging.platform, 'mock')
    })

    test('handles webhook verification via GET', async () => {
      const adapter = createMockAdapter({
        verifyResult: { verified: true, response: 'challenge-token-123' },
      })

      wireMessaging({
        name: 'test-verify',
        type: 'webhook',
        route: '/webhooks/verify',
        adapter,
        func: { func: async () => {} },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      const request = new Request(
        'http://localhost/webhooks/verify?hub.mode=subscribe&hub.verify_token=tok&hub.challenge=challenge-token-123',
        { method: 'GET' }
      )

      const response = await fetch(request)
      assert.equal(response.status, 200)

      const body = await response.text()
      assert.equal(body, 'challenge-token-123')
    })

    test('failed webhook verification returns 401', async () => {
      const adapter = createMockAdapter({
        verifyResult: { verified: false },
      })

      wireMessaging({
        name: 'test-verify-fail',
        type: 'webhook',
        route: '/webhooks/verify-fail',
        adapter,
        func: { func: async () => {} },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      const request = new Request(
        'http://localhost/webhooks/verify-fail?hub.mode=subscribe&hub.verify_token=wrong',
        { method: 'GET' }
      )

      const response = await fetch(request)
      assert.equal(response.status, 401)
    })

    test('handles POST-based verification (Slack style)', async () => {
      const adapter = createMockAdapter({
        parseResult: null,
        verifyResult: {
          verified: true,
          response: { challenge: 'abc123' },
        },
      })

      wireMessaging({
        name: 'test-slack-verify',
        type: 'webhook',
        route: '/webhooks/slack',
        adapter,
        func: { func: async () => {} },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      const request = new Request('http://localhost/webhooks/slack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'url_verification',
          challenge: 'abc123',
        }),
      })

      const response = await fetch(request)
      assert.equal(response.status, 200)

      const body = await response.json()
      assert.deepEqual(body, { challenge: 'abc123' })
    })

    test('wire.messaging.reply() sends proactive messages', async () => {
      const adapter = createMockAdapter()
      let capturedMessaging: any

      wireMessaging({
        name: 'test-proactive',
        type: 'webhook',
        route: '/webhooks/proactive',
        adapter,
        func: {
          func: async (_services: any, _data: any, wire: any) => {
            capturedMessaging = wire.messaging
            await wire.messaging.reply({ text: 'proactive msg' })
          },
        },
      })

      seedCompiledMeta()
      httpRouter.initialize()

      const request = new Request('http://localhost/webhooks/proactive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderId: 'user-3', text: 'trigger' }),
      })

      await fetch(request)

      assert.equal(adapter.sentMessages.length, 1)
      assert.equal(adapter.sentMessages[0].message.text, 'proactive msg')
    })
  })

  describe('type: webhook errors', () => {
    test('throws if no route provided for webhook', () => {
      const adapter = createMockAdapter()

      assert.throws(
        () =>
          wireMessaging({
            name: 'no-route',
            type: 'webhook',
            adapter,
            func: { func: async () => {} },
          }),
        /requires a route/
      )
    })
  })

  describe('type: listener', () => {
    test('stores messaging config in pikkuState', () => {
      const adapter = createMockAdapter()

      wireMessaging({
        name: 'test-listener',
        type: 'listener',
        adapter,
        func: { func: async () => {} },
      })

      const wirings = pikkuState(null, 'messaging', 'wirings')
      assert.ok(wirings.has('test-listener'))
      assert.equal(wirings.get('test-listener').type, 'listener')
    })
  })

  describe('createListenerMessageHandler', () => {
    test('creates handler that processes messages', async () => {
      const adapter = createMockAdapter()
      const funcCalls: any[] = []

      const config = {
        name: 'test-listener',
        type: 'listener' as const,
        adapter,
        func: {
          func: async (_services: any, data: any, wire: any) => {
            funcCalls.push({ data, messaging: wire.messaging })
            return { text: 'listener-reply' }
          },
        },
      }

      wireMessaging(config)

      const singletonServices = pikkuState(null, 'package', 'singletonServices')
      const handleMessage = createListenerMessageHandler(
        'test-listener',
        config,
        singletonServices
      )

      await handleMessage({
        senderId: 'listener-user',
        text: 'hello from listener',
      })

      assert.equal(funcCalls.length, 1)
      assert.equal(funcCalls[0].data.senderId, 'listener-user')
      assert.equal(funcCalls[0].data.text, 'hello from listener')
      assert.equal(funcCalls[0].messaging.platform, 'mock')

      assert.equal(adapter.sentMessages.length, 1)
      assert.equal(adapter.sentMessages[0].message.text, 'listener-reply')
    })

    test('handler ignores events when adapter returns null', async () => {
      const adapter = createMockAdapter({ parseResult: null })
      const funcCalls: any[] = []

      const config = {
        name: 'test-listener-ignore',
        type: 'listener' as const,
        adapter,
        func: {
          func: async () => {
            funcCalls.push(true)
          },
        },
      }

      wireMessaging(config)

      const singletonServices = pikkuState(null, 'package', 'singletonServices')
      const handleMessage = createListenerMessageHandler(
        'test-listener-ignore',
        config,
        singletonServices
      )

      await handleMessage({ type: 'delivery_receipt' })

      assert.equal(funcCalls.length, 0)
    })
  })

  describe('messaging: true metadata flag', () => {
    test('messaging webhooks adds messaging meta to pikkuState', () => {
      const adapter = createMockAdapter()

      wireMessaging({
        name: 'test-meta',
        type: 'webhook',
        route: '/webhooks/meta',
        adapter,
        func: { func: async () => {} },
      })

      const wirings = pikkuState(null, 'messaging', 'wirings')
      const config = wirings.get('test-meta')
      assert.ok(config)
      assert.equal(config.type, 'webhook')
      assert.equal(config.name, 'test-meta')
    })
  })

  describe('type: websocket', () => {
    test('registers channel config', () => {
      const adapter = createMockAdapter()

      wireMessaging({
        name: 'test-ws',
        type: 'websocket',
        route: '/messaging/ws',
        adapter,
        func: { func: async () => {} },
      })

      const channels = pikkuState(null, 'channel', 'channels')
      assert.ok(channels.has('test-ws'))
    })

    test('throws if no route provided', () => {
      const adapter = createMockAdapter()

      assert.throws(
        () =>
          wireMessaging({
            name: 'no-route-ws',
            type: 'websocket',
            adapter,
            func: { func: async () => {} },
          }),
        /requires a route/
      )
    })
  })
})
