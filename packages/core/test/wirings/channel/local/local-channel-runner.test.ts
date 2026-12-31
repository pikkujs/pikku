import { test, beforeEach, afterEach } from 'node:test'
import * as assert from 'node:assert/strict'
import { InMemorySessionStore } from '../../../../src/services/in-memory-session-store.js'
import { runLocalChannel } from '../../../../src/wirings/channel/local/local-channel-runner.js'
import { pikkuState, resetPikkuState } from '../../../../src/pikku-state.js'
import { wireChannel } from '../../../../src/wirings/channel/channel-runner.js'
import { addFunction } from '../../../../src/function/function-runner.js'
import { addHTTPMiddleware } from '../../../../src/wirings/http/http-runner.js'
import type {
  HTTPMethod,
  PikkuHTTPRequest,
  PikkuHTTPResponse,
  PikkuQuery,
} from '../../../../src/wirings/http/http.types.js'
import type { SerializeOptions } from 'cookie'
import { httpRouter } from '../../../../src/wirings/http/routers/http-router.js'
import { pikkuMiddleware } from '../../../../src/middleware/middleware-factories.js'
const mockLogger = {
  info: () => {},
  error: () => {},
  warn: () => {},
  debug: () => {},
}

const mockSingletonServices = {
  logger: mockLogger,
} as any

export class PikkuMockRequest implements PikkuHTTPRequest {
  private _params: Record<string, string | string[] | undefined> = {}

  constructor(
    private _route: string,
    private _method: HTTPMethod
  ) {}

  method(): HTTPMethod {
    return this._method
  }
  path(): string {
    return this._route
  }
  json(): Promise<unknown> {
    throw new Error('Method not implemented.')
  }
  arrayBuffer(): Promise<ArrayBuffer> {
    throw new Error('Method not implemented.')
  }
  headers(): Record<string, string> {
    return {}
  }
  header(headerName: string): string | null {
    return this.headers()[headerName] ?? null
  }
  cookie(name?: string): string | null {
    throw new Error('Method not implemented.')
  }
  params(): Partial<Record<string, string | string[]>> {
    return this._params
  }
  setParams(params: Record<string, string | string[] | undefined>): void {
    this._params = params
  }
  query(): PikkuQuery {
    throw new Error('Method not implemented.')
  }
  public async data() {
    return { test: 'data' }
  }
}

export class PikkuMockResponse implements PikkuHTTPResponse {
  public _status: number = 200

  public get statusCode(): number {
    return this._status
  }

  status(code: number): this {
    this._status = code
    return this
  }

  cookie(name: string, value: string | null, options: SerializeOptions): this {
    throw new Error('Method not implemented.')
  }
  header(name: string, value: string | string[]): this {
    throw new Error('Method not implemented.')
  }
  arrayBuffer(data: XMLHttpRequestBodyInit): this {
    throw new Error('Method not implemented.')
  }
  json(data: unknown): this {
    return this
  }
  redirect(location: string, status?: number): this {
    throw new Error('Method not implemented.')
  }
}

const mockCreateWireServices = async () => ({
  wireServiceMock: true,
})

beforeEach(() => {
  resetPikkuState()
  httpRouter.reset()
  pikkuState(null, 'package', 'singletonServices', mockSingletonServices as any)
  pikkuState(null, 'package', 'factories', {
    createWireServices: mockCreateWireServices,
  } as any)
})

afterEach(() => {
  resetPikkuState()
  httpRouter.reset()
})

test('runChannel should return undefined and 404 if no matching channel is found', async () => {
  const mockResponse = new PikkuMockResponse()

  const result = await runLocalChannel({
    channelId: 'test-channel-id',
    request: new PikkuMockRequest('/non-existent-channel', 'get'),
    response: mockResponse,
  })

  assert.equal(
    result,
    undefined,
    'Should return undefined if no channel matches'
  )
  assert.equal(mockResponse._status, 404, 'Should set response status to 404')
})

test('runChannel should return a channel handler if channel matches and no auth required', async () => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', mockSingletonServices as any)
  pikkuState(null, 'package', 'factories', {
    createWireServices: mockCreateWireServices,
  } as any)

  pikkuState(null, 'channel', 'meta', {
    test: {
      name: 'test',
      route: '/test-channel',
    },
  } as any)
  wireChannel({
    name: 'test',
    route: '/test-channel',
    auth: false,
  })

  httpRouter.initialize()

  const result = await runLocalChannel({
    channelId: 'test-channel-id',
    request: new PikkuMockRequest('/test-channel', 'get'),
    response: new PikkuMockResponse(),
    route: '/test-channel',
  })

  assert.ok(result, 'Should return a PikkuChannelHandler instance')

  await result.open()
})

test('upgrade middleware can stop a local connection before lookup', async () => {
  addHTTPMiddleware('*', [
    pikkuMiddleware(async (_services, { http }) => {
      http?.response?.status(429)
    }),
  ])
  const response = new PikkuMockResponse()
  const handler = await runLocalChannel({
    channelId: 'stopped',
    request: new PikkuMockRequest('/missing', 'get'),
    response,
  })
  assert.equal(handler, undefined)
  assert.equal(response.statusCode, 429)
})

test('runChannel should close wire services once when channel closes', async () => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', mockSingletonServices as any)
  let closeCount = 0

  pikkuState(null, 'channel', 'meta', {
    test: {
      name: 'test',
      route: '/test-channel',
    },
  } as any)
  wireChannel({
    name: 'test',
    route: '/test-channel',
    auth: false,
  })

  httpRouter.initialize()

  pikkuState(null, 'package', 'factories', {
    createWireServices: async () => ({
      tracked: {
        close: async () => {
          closeCount += 1
        },
      },
    }),
  } as any)

  const result = await runLocalChannel({
    channelId: 'test-channel-id',
    request: new PikkuMockRequest('/test-channel', 'get'),
    response: new PikkuMockResponse(),
    route: '/test-channel',
  })

  assert.ok(result)
  assert.equal(closeCount, 0)

  await result.close()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(closeCount, 1)

  await result.close()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(closeCount, 1)
})

const failingChannel = async () => {
  let closed = 0
  let disconnected = 0
  pikkuState(null, 'package', 'factories', {
    createWireServices: async () => ({
      tracked: {
        close: async () => {
          closed++
        },
      },
    }),
  } as any)
  pikkuState(null, 'channel', 'meta', {
    failing: {
      name: 'failing',
      route: '/failing',
      disconnect: { pikkuFuncId: 'failDisconnect' },
      message: { pikkuFuncId: 'failMessage' },
      messageWirings: {},
    },
  } as any)
  for (const pikkuFuncId of ['failDisconnect', 'failMessage']) {
    pikkuState(null, 'function', 'meta')[pikkuFuncId] = {
      pikkuFuncId,
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    } as any
  }
  wireChannel({
    name: 'failing',
    route: '/failing',
    auth: false,
    onDisconnect: {
      auth: false,
      func: async () => {
        disconnected++
        throw new Error('disconnect failed')
      },
    },
    onMessage: {
      auth: false,
      func: async () => {
        throw new Error('message failed')
      },
    },
  } as any)
  httpRouter.initialize()
  const handler = await runLocalChannel({
    channelId: 'failing-id',
    request: new PikkuMockRequest('/failing', 'get'),
    response: new PikkuMockResponse(),
    route: '/failing',
  })
  assert.ok(handler)
  handler.registerOnSend(() => {
    throw new Error('transport gone')
  })
  await handler.open()
  return { handler, counts: () => ({ disconnected, closed }) }
}

test('a disconnect failure after transport loss still closes each wire service once', async () => {
  const { handler, counts } = await failingChannel()
  await handler.transportClosed()
  await handler.close()
  assert.deepEqual(counts(), { disconnected: 1, closed: 1 })
})

test('a failed error reply does not prevent channel shutdown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { handler, counts } = await failingChannel()
  await assert.rejects(handler.message('hello'), /transport gone/)
  t.mock.timers.tick(200)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(handler.getChannel().state, 'closed')
  assert.deepEqual(counts(), { disconnected: 1, closed: 1 })
})

test('runChannel should run HTTP middleware on websocket upgrade and establish session', async () => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', mockSingletonServices as any)
  pikkuState(null, 'package', 'factories', {
    createWireServices: mockCreateWireServices,
  } as any)

  addHTTPMiddleware(
    '*',
    [
      pikkuMiddleware(async (_services, { setSession }, next) => {
        await setSession?.({ userId: 'user-1' } as any)
        await next()
      }),
    ],
    null
  )

  pikkuState(null, 'channel', 'meta', {
    test: {
      name: 'test',
      route: '/test-channel',
      messageWirings: {
        action: {
          ping: {
            pikkuFuncId: 'test:ping',
          },
        },
      },
    },
  } as any)
  pikkuState(null, 'function', 'meta')['test:ping'] = {
    pikkuFuncId: 'test:ping',
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
  wireChannel({
    name: 'test',
    route: '/test-channel',
    onMessageWiring: {
      action: {
        ping: {
          func: async (_services, data) => data,
        },
      },
    },
  } as any)

  httpRouter.initialize()

  const result = await runLocalChannel({
    channelId: 'test-channel-id',
    request: new PikkuMockRequest('/test-channel', 'get'),
    response: new PikkuMockResponse(),
    route: '/test-channel',
  })

  assert.ok(result)
  let sent: unknown
  result.registerOnSend((message) => {
    sent = message
  })
  await result.message(JSON.stringify({ action: 'ping' }))
  assert.deepEqual(sent, { action: 'ping' })
})

test('outbound middleware sees explicit sends and returned replies once each', async () => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', mockSingletonServices)
  pikkuState(null, 'channel', 'meta', {
    replies: {
      name: 'replies',
      route: '/replies',
      message: { pikkuFuncId: 'reply' },
      messageWirings: {},
    },
  } as any)
  pikkuState(null, 'function', 'meta')['reply'] = {
    pikkuFuncId: 'reply',
    sessionless: true,
  } as any
  wireChannel({
    name: 'replies',
    route: '/replies',
    auth: false,
    channelMiddleware: [
      async (_services, event, next) => next({ wrapped: event }),
    ],
    onMessage: {
      auth: false,
      func: async (_services, _input, { channel }) => {
        await channel.send({ phase: 'progress' })
        return { phase: 'done' }
      },
    },
  } as any)
  httpRouter.initialize()
  const handler = await runLocalChannel({
    channelId: 'test-replies',
    request: new PikkuMockRequest('/replies', 'get'),
    response: new PikkuMockResponse(),
    route: '/replies',
  })
  assert.ok(handler)
  const sent: unknown[] = []
  handler.registerOnSend((event) => {
    sent.push(event)
  })
  await handler.open()
  await handler.message('{}')
  await handler.close()
  assert.deepEqual(sent, [
    { wrapped: { phase: 'progress' } },
    { wrapped: { phase: 'done' } },
  ])
})

test('a message handler that returns nothing does not attempt to send', async () => {
  // The connect path already guards this; the message path did not, so a handler
  // with nothing to say produced `send requires a non-empty message` on every
  // message. Messaging websockets hit it every time — their generated message
  // handler returns undefined by design — which is why a chat messaging could
  // accept a connection and never deliver anything to its handler.
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', mockSingletonServices as any)
  pikkuState(null, 'package', 'factories', {
    createWireServices: mockCreateWireServices,
  } as any)

  const sent: unknown[] = []
  let handled = 0

  pikkuState(null, 'channel', 'meta', {
    quiet: {
      name: 'quiet',
      route: '/quiet-channel',
      message: { pikkuFuncId: 'quietMessage' },
      messageWirings: {},
    },
  } as any)
  pikkuState(null, 'function', 'meta')['quietMessage'] = {
    pikkuFuncId: 'quietMessage',
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
  const quietMessage = {
    auth: false,
    func: async () => {
      handled++
      return undefined
    },
  }
  wireChannel({
    name: 'quiet',
    route: '/quiet-channel',
    auth: false,
    onMessage: quietMessage as any,
  } as any)

  httpRouter.initialize()

  const handler = await runLocalChannel({
    channelId: 'quiet-channel-id',
    request: new PikkuMockRequest('/quiet-channel', 'get'),
    response: new PikkuMockResponse(),
    route: '/quiet-channel',
  })
  assert.ok(handler)
  handler.registerOnSend((message: unknown) => {
    sent.push(message)
  })
  await handler.open()

  await handler.message(JSON.stringify({ text: 'hello' }))

  assert.equal(handled, 1, 'the handler should have run')
  assert.deepEqual(
    sent,
    [],
    'nothing should have been sent for an empty result'
  )
})

test('a missing session store leaves heartbeat active without negotiating a key', async () => {
  pikkuState(null, 'channel', 'meta', {
    editor: { name: 'editor', route: '/editor' },
  } as any)
  wireChannel({
    name: 'editor',
    route: '/editor',
    auth: true,
    resume: true,
    heartbeat: { interval: '20ms', timeout: '300ms' },
  })
  httpRouter.initialize()
  const handler = await runLocalChannel({
    channelId: 'no-store',
    request: new PikkuMockRequest('/editor', 'get'),
  })
  assert.ok(handler)
  const frames: unknown[] = []
  handler.registerOnSend((frame) => frames.push(frame))
  const ping = new Promise<void>((resolve) => handler.registerPing(resolve))
  await handler.open()
  try {
    await Promise.race([
      ping,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('No ping')), 500)
      ),
    ])
    assert.deepEqual(frames, [])
    handler.pong()
    assert.equal(handler.getChannel().state, 'open')
  } finally {
    await handler.close()
  }
})

test('an opted-out channel cannot depend on heartbeat expiry for resumption', () => {
  assert.throws(
    () =>
      wireChannel({
        name: 'invalid',
        route: '/invalid',
        resume: true,
        heartbeat: false,
      }),
    /heartbeat expiry/
  )
})

test('an authenticated channel without a host channel store stays ordinary', async () => {
  pikkuState(null, 'package', 'singletonServices', {
    ...mockSingletonServices,
    sessionStore: new InMemorySessionStore(),
  })
  addHTTPMiddleware(
    '*',
    [
      pikkuMiddleware(async (_services, { setSession }, next) => {
        await setSession?.({ userId: 'reader', sessionId: 'login' })
        await next()
      }),
    ],
    null
  )
  pikkuState(null, 'channel', 'meta', {
    editor: { name: 'editor', route: '/editor' },
  } as any)
  wireChannel({ name: 'editor', route: '/editor', auth: true, resume: true })
  httpRouter.initialize()
  const handler = await runLocalChannel({
    channelId: 'no-channel-store',
    request: new PikkuMockRequest('/editor', 'get'),
  })
  assert.ok(handler)
  const frames: unknown[] = []
  handler.registerOnSend((frame) => frames.push(frame))
  try {
    await handler.open()
    assert.deepEqual(frames, [])
  } finally {
    await handler.close()
  }
})
