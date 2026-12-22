import { test, describe, beforeEach } from 'node:test'
import { createHmac } from 'node:crypto'
import * as assert from 'assert'
import {
  wireMessaging,
  createListenerMessageHandler,
} from '../../../src/wirings/messaging/messaging-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { httpRouter } from '../../../src/wirings/http/routers/http-router.js'
import { fetch } from '../../../src/wirings/http/http-runner.js'
import { InMemoryTriggerSourceStore } from '../../../src/services/trigger-source-store.js'
import { runtimeStatusFor } from '../../../src/services/runtime-status-recorder.js'
import {
  ForbiddenError,
  UnauthorizedError,
} from '../../../src/errors/errors.js'
import type { MessagingAdapter } from '../../../src/wirings/messaging/messaging.types.js'
import type { CorePikkuMiddleware } from '../../../src/middleware/middleware.types.js'

const adapter = (verified?: boolean): MessagingAdapter => ({
  name: 'mock',
  parse: (data: any) =>
    data?.text
      ? { senderId: data.senderId ?? 's', text: data.text, raw: data }
      : null,
  send: async () => {},
  init: async () => {},
  close: async () => {},
  ...(verified === undefined
    ? {}
    : {
        verifyWebhook: () =>
          verified
            ? { verified: true as const, response: 'ok' }
            : { verified: false as const },
      }),
})

/**
 * Adapter-style verification as the real Slack adapter does it: the signature
 * is checked inside `verifyWebhook`, which throws on a bad one and returns
 * `verified: false` for an ordinary signed event.
 */
const signedAdapter = (): MessagingAdapter => ({
  ...adapter(),
  verifyWebhook: (data: any, request: any) => {
    const expected = createHmac('sha256', 'secret')
      .update(JSON.stringify(data ?? {}))
      .digest('hex')
    if (request?.header?.('x-sig') !== expected) {
      throw new UnauthorizedError('Slack signature does not match')
    }
    return data?.type === 'url_verification'
      ? { verified: true as const, response: { challenge: data.challenge } }
      : { verified: false as const }
  },
})
const sign = (body: unknown) =>
  createHmac('sha256', 'secret').update(JSON.stringify(body)).digest('hex')

let store: InMemoryTriggerSourceStore | undefined

const setup = (withStore = true) => {
  resetPikkuState()
  httpRouter.reset()
  store = withStore ? new InMemoryTriggerSourceStore() : undefined
  pikkuState(null, 'package', 'singletonServices', {
    config: {},
    logger: { info() {}, warn() {}, error() {} },
    variables: {},
    secrets: {},
    ...(store ? { triggerSourceStore: store } : {}),
  } as any)
  pikkuState(null, 'package', 'factories', {
    createWireServices: async () => ({}),
  } as any)
}

const seedMeta = () => {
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

const flush = () =>
  runtimeStatusFor(
    pikkuState(null, 'package', 'singletonServices') as any
  )?.flush()

const wire = (
  route: string,
  opts: { verified?: boolean; middleware?: CorePikkuMiddleware[] } = {}
) => {
  wireMessaging({
    name: 'slack',
    type: 'webhook',
    route,
    adapter: adapter(opts.verified),
    middleware: opts.middleware,
    func: { func: async () => {} },
  } as any)
  seedMeta()
  httpRouter.initialize()
}

const post = (
  route: string,
  body: unknown,
  headers: Record<string, string> = {}
) =>
  fetch(
    new Request(`http://localhost${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  )

describe('messaging status', () => {
  beforeEach(() => setup())

  test('a successful verification handshake records verifiedAt', async () => {
    wire('/hook', { verified: true })
    const response = await fetch(new Request('http://localhost/hook?c=1'))
    assert.equal(response.status, 200)
    await flush()
    const [row] = await store!.listMessagingStatuses()
    assert.equal(row!.name, 'slack')
    assert.ok(row!.verifiedAt)
    assert.equal(row!.rejected, null)
  })

  test('a failed verification handshake records the refusal, not a verification', async () => {
    wire('/hook', { verified: false })
    const response = await fetch(new Request('http://localhost/hook?c=1'))
    assert.equal(response.status, 401)
    await flush()
    const [row] = await store!.listMessagingStatuses()
    assert.equal(row!.verifiedAt, null)
    assert.equal(row!.rejected!.reason, 'Webhook verification failed')
  })

  test('an accepted message records lastMessageAt', async () => {
    wire('/hook')
    assert.equal((await post('/hook', { text: 'hi' })).status, 200)
    await flush()
    const [row] = await store!.listMessagingStatuses()
    assert.ok(row!.lastMessageAt)
    assert.equal(row!.rejected, null)
  })

  test('a payload the adapter does not parse is not a message', async () => {
    wire('/hook')
    assert.equal((await post('/hook', { nothing: true })).status, 200)
    await flush()
    assert.deepEqual(await store!.listMessagingStatuses(), [])
  })

  test('middleware refusing the request records rejected with its reason', async () => {
    const badSignature: CorePikkuMiddleware = async () => {
      throw new UnauthorizedError('bad signature')
    }
    wire('/hook', { middleware: [badSignature] })
    assert.equal((await post('/hook', { text: 'hi' })).status, 401)
    await flush()
    const [row] = await store!.listMessagingStatuses()
    assert.equal(row!.rejected!.reason, 'bad signature')
    assert.equal(row!.lastMessageAt, null)
  })

  test('a handler that fails for another reason is still an accepted message', async () => {
    const broken: CorePikkuMiddleware = async () => {
      throw new Error('boom')
    }
    wire('/hook', { middleware: [broken] })
    assert.equal((await post('/hook', { text: 'hi' })).status, 500)
    await flush()
    const [row] = await store!.listMessagingStatuses()
    assert.ok(row!.lastMessageAt)
    assert.equal(row!.rejected, null)
  })

  test('a messaging listener records messages and refusals the same way', async () => {
    const forbid: CorePikkuMiddleware = async (_s, wire) => {
      if ((wire as any).messaging?.senderId === 'bad') {
        throw new ForbiddenError('not allowed')
      }
    }
    const config = {
      name: 'wa',
      type: 'listener' as const,
      adapter: adapter(),
      middleware: [forbid],
      func: { func: async () => {} },
    }
    wireMessaging(config as any)
    const handle = createListenerMessageHandler(
      'wa',
      config as any,
      pikkuState(null, 'package', 'singletonServices')
    )
    await handle({ text: 'hi' })
    await assert.rejects(handle({ text: 'hi', senderId: 'bad' }), /not allowed/)
    await flush()
    const [row] = await store!.listMessagingStatuses()
    assert.ok(row!.lastMessageAt)
    assert.equal(row!.rejected!.reason, 'not allowed')
  })

  test('an app with no store handles requests exactly as before', async () => {
    setup(false)
    wire('/hook')
    assert.equal((await post('/hook', { text: 'hi' })).status, 200)
    assert.equal(store, undefined)
  })

  describe('an adapter that checks the signature inside verifyWebhook', () => {
    const wireSigned = () => {
      wireMessaging({
        name: 'slack',
        type: 'webhook',
        route: '/hook',
        adapter: signedAdapter(),
        func: { func: async () => {} },
      } as any)
      seedMeta()
      httpRouter.initialize()
    }

    test('a forged POST is a 401 and is recorded as rejected', async () => {
      wireSigned()
      const response = await post('/hook', { text: 'hi' }, { 'x-sig': 'nope' })
      assert.equal(response.status, 401)
      await flush()
      const [row] = await store!.listMessagingStatuses()
      assert.equal(row!.rejected!.reason, 'Slack signature does not match')
      assert.equal(row!.lastMessageAt, null)
      assert.equal(row!.verifiedAt, null)
    })

    test('a signed event counts as verification evidence and as a message', async () => {
      wireSigned()
      const body = { text: 'hi' }
      assert.equal(
        (await post('/hook', body, { 'x-sig': sign(body) })).status,
        200
      )
      await flush()
      const [row] = await store!.listMessagingStatuses()
      assert.ok(
        row!.verifiedAt,
        'verifiedAt follows signed traffic, not just the handshake'
      )
      assert.ok(row!.lastMessageAt)
      assert.equal(row!.rejected, null)
    })

    test('a flood of forged POSTs is one write, not one per request', async () => {
      wireSigned()
      let writes = 0
      const record = store!.recordMessagingStatus.bind(store!)
      store!.recordMessagingStatus = async (name, patch) => {
        writes++
        await record(name, patch)
      }
      for (let i = 0; i < 20; i++) {
        await post('/hook', { text: 'x' }, { 'x-sig': 'nope' })
      }
      assert.equal(writes, 1)
    })

    test('a bare GET is a probe and records nothing; a GET with parameters that throws is rejected', async () => {
      wireSigned()
      assert.equal(
        (await fetch(new Request('http://localhost/hook'))).status,
        401
      )
      await flush()
      assert.deepEqual(await store!.listMessagingStatuses(), [])

      assert.equal(
        (await fetch(new Request('http://localhost/hook?hub.challenge=1')))
          .status,
        401
      )
      await flush()
      const [row] = await store!.listMessagingStatuses()
      assert.equal(row!.rejected!.reason, 'Slack signature does not match')
    })
  })
})
