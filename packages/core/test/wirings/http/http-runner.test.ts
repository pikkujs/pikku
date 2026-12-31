import { test, describe, beforeEach, afterEach } from 'node:test'
import * as assert from 'assert'
import { NotFoundError } from '../../../src/errors/errors.js'
import type { JSONValue } from '../../../src/utils.js'
import type { CorePikkuMiddleware } from '../../../src/middleware/middleware.types.js'
import {
  addHTTPMiddleware,
  createHTTPWire,
  fetch,
  fetchData,
  pikkuFetch,
  wireHTTP,
} from '../../../src/wirings/http/http-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import {
  PikkuMockRequest,
  PikkuMockResponse,
} from '../channel/local/local-channel-runner.test.js'
import { addFunction } from '../../../src/function/function-runner.js'
import { httpRouter } from '../../../src/wirings/http/routers/http-router.js'
import { authCookie } from '../../../src/middleware/auth-cookie.js'

const sessionMiddleware: CorePikkuMiddleware = async (services, wire, next) => {
  await wire.setSession?.({ userId: 'test' } as any)
  await next()
}

class TestRequest extends PikkuMockRequest {
  private _headers: Record<string, string> = {}
  private _data: unknown = {}

  setHeaders(headers: Record<string, string>) {
    this._headers = headers
  }

  setData(data: unknown) {
    this._data = data
  }

  headers(): Record<string, string> {
    return this._headers
  }

  header(headerName: string): string | null {
    return this._headers[headerName] ?? null
  }

  async data() {
    return this._data
  }
}

class TestResponse extends PikkuMockResponse {
  public headersMap = new Map<string, string | string[]>()
  public jsonBody: unknown
  public bufferBody: unknown
  public frames: unknown[] = []
  public mode: 'stream' | null = null
  public closed = false

  header(name: string, value: string | string[]): this {
    this.headersMap.set(name, value)
    return this
  }

  arrayBuffer(data: XMLHttpRequestBodyInit): this {
    this.bufferBody = data
    this.frames.push(data)
    return this
  }

  json(data: unknown): this {
    this.jsonBody = data
    return this
  }

  redirect(location: string, status: number = 302): this {
    this.status(status)
    return this.header('Location', location)
  }

  setMode(mode: 'stream') {
    this.mode = mode
  }

  close() {
    this.closed = true
  }
}

const setHTTPFunctionMap = (func: any) => {
  pikkuState(null, 'function', 'meta', {
    pikku_func_name: {
      pikkuFuncId: 'pikku_func_name',
      services: ['userSession'],
    },
  } as any)
  pikkuState(null, 'http', 'meta', {
    get: {
      test: {
        pikkuFuncId: 'pikku_func_name',
        route: 'test',
        method: 'get',
      },
    },
    post: {},
    delete: {},
    patch: {},
    head: {},
    put: {},
    options: {},
  })
  addFunction('pikku_func_name', { func })
}

const setRouteMeta = (
  route: string,
  method:
    'get' | 'post' | 'put' | 'delete' | 'patch' | 'head' | 'options' = 'get',
  overrides: Record<string, unknown> = {}
) => {
  const meta = pikkuState(null, 'http', 'meta')
  meta[method][route] = {
    pikkuFuncId: 'pikku_func_name',
    route,
    method,
    ...overrides,
  } as any
  pikkuState(null, 'function', 'meta')['pikku_func_name'] = {
    pikkuFuncId: 'pikku_func_name',
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
    permissions: undefined,
    middleware: undefined,
  } as any
}

describe('fetch', () => {
  let request: any
  let response: any

  beforeEach(() => {
    resetPikkuState()
    httpRouter.reset()

    const singletonServices = {
      logger: {
        info: () => {},
        warn: () => {},
        error: () => {},
      },
    }

    const createWireServices = async () => ({})

    pikkuState(null, 'package', 'singletonServices', singletonServices as any)
    pikkuState(null, 'package', 'factories', { createWireServices } as any)

    request = new PikkuMockRequest('/test', 'get')
    response = new PikkuMockResponse()

    request.getData = async () => ({})
    request.getHeader = (name: string) =>
      name === 'content-type' ? 'application/json' : undefined
    response.setStatus = (status: number) => {}
    response.setJson = (json: JSONValue) => {}
  })

  afterEach(() => {})

  test('should throw RouteNotFoundError when no matching route is found', async () => {
    await assert.rejects(
      async () =>
        fetch(request, {
          bubbleErrors: true,
        }),
      NotFoundError
    )
  })

  test('should call the route function and return its result when a matching route is found', async () => {
    const routeFunc = async () => ({ success: true })
    setHTTPFunctionMap(routeFunc)

    wireHTTP({
      route: 'test',
      method: 'get',
      func: { func: routeFunc, middleware: [sessionMiddleware] },
    })

    httpRouter.initialize()

    const result = await fetch(request)

    assert.deepStrictEqual(await result.json(), { success: true })
  })

  test('should verify permissions if provided', async () => {
    const permissions = { test: async () => true }
    const routeFunc = async () => ({ success: true })
    setHTTPFunctionMap(routeFunc)

    wireHTTP({
      route: 'test',
      method: 'get',
      func: {
        func: routeFunc,
        permissions,
        middleware: [sessionMiddleware],
      },
    })

    await fetch(request)

    assert.strictEqual(await permissions.test(), true)
  })

  test('should handle errors and set appropriate response', async () => {
    const error = new Error('Test error')
    const routeFunc = async () => {
      throw error
    }
    setHTTPFunctionMap(routeFunc)
    wireHTTP({
      route: 'test',
      method: 'get',
      func: { func: routeFunc, middleware: [sessionMiddleware] },
    })
    await assert.rejects(
      async () =>
        fetch(request, {
          bubbleErrors: true,
        }),
      error
    )
  })
})

// knowledge: decisions/security/set-session-persists-and-set-initial-session-does-not.md
describe('setSession from middleware', () => {
  const COOKIE = authCookie({
    name: 'session',
    expiresIn: { value: 1, unit: 'day' },
    options: {},
  })

  let stored: Map<string, unknown>

  beforeEach(() => {
    resetPikkuState()
    httpRouter.reset()
    stored = new Map()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { info: () => {}, warn: () => {}, error: () => {} },
      sessionStore: {
        get: async (id: string) => stored.get(id),
        set: async (id: string, session: unknown) => {
          stored.set(id, session)
        },
        clear: async (id: string) => {
          stored.delete(id)
        },
      },
      jwt: {
        encode: async (_expiresIn: unknown, session: unknown) =>
          `jwt.${JSON.stringify(session)}`,
        decode: async (token: string) =>
          token === 'existing' ? { userId: 'cookie-user' } : undefined,
      },
    } as any)
    pikkuState(null, 'package', 'factories', {
      createWireServices: async () => ({}),
    } as any)
  })

  // Middleware is combined once per route, so each test wires its own.
  const wireWith = (route: string, middleware: CorePikkuMiddleware[]) => {
    let seen: unknown
    const func = async (_services: any, _data: any, wire: any) => {
      seen = wire.session
      return { ok: true }
    }
    setHTTPFunctionMap(func)
    const meta = pikkuState(null, 'http', 'meta')
    meta.get[route] = { ...meta.get.test, route } as any
    wireHTTP({ route, method: 'get', func: { func, middleware } })
    httpRouter.initialize()
    return () => seen
  }

  test('persists the session and re-issues the cookie, as it does from a function body', async () => {
    const signIn: CorePikkuMiddleware = async (_services, wire, next) => {
      await wire.setSession?.({ userId: 'signed-in' } as any)
      await next()
    }
    const seen = wireWith('sign-in', [COOKIE, signIn])

    const result = await fetch(new Request('http://localhost/sign-in'))

    assert.strictEqual(result.status, 200)
    assert.deepStrictEqual(seen(), { userId: 'signed-in' })
    assert.deepStrictEqual(stored.get('signed-in'), { userId: 'signed-in' })
    assert.match(
      result.headers.get('set-cookie') ?? '',
      /^session=jwt\.%7B%22userId%22%3A%22signed-in%22%7D/
    )
  })

  test('a broken escape in a path parameter is answered with 400', async () => {
    wireWith('users/:id', [])

    const result = await fetch(new Request('http://localhost/users/%'))

    assert.strictEqual(result.status, 400)
  })

  test('setInitialSession reaches the function body without persisting or re-issuing', async () => {
    const seen = wireWith('restore', [COOKIE])

    const result = await fetch(
      new Request('http://localhost/restore', {
        headers: { cookie: 'session=existing' },
      })
    )

    assert.strictEqual(result.status, 200)
    assert.deepStrictEqual(seen(), { userId: 'cookie-user' })
    assert.strictEqual(stored.size, 0)
    assert.strictEqual(result.headers.get('set-cookie'), null)
  })
})

describe('http-runner helpers', () => {
  beforeEach(() => {
    resetPikkuState()
    httpRouter.reset()
    pikkuState(null, 'package', 'singletonServices', {
      logger: {
        info: () => {},
        warn: () => {},
        error: () => {},
      },
    } as any)
    pikkuState(null, 'package', 'factories', {
      createWireServices: async () => ({}),
    } as any)
  })

  test('addHTTPMiddleware registers a route middleware group', () => {
    const middleware = [sessionMiddleware]

    assert.strictEqual(addHTTPMiddleware('/api/*', middleware), middleware)
    assert.strictEqual(
      pikkuState(null, 'middleware', 'httpGroup')['/api/*'],
      middleware
    )
  })

  test('addHTTPMiddleware composes repeated registrations for the same pattern', () => {
    const first: CorePikkuMiddleware = async (_s, _w, next) => next()
    const second: CorePikkuMiddleware = async (_s, _w, next) => next()

    addHTTPMiddleware('*', [first])
    addHTTPMiddleware('*', [second])

    assert.deepEqual(pikkuState(null, 'middleware', 'httpGroup')['*'], [
      first,
      second,
    ])
  })

  test('createHTTPWire combines request and response when present', () => {
    const req = new TestRequest('/x', 'get')
    const res = new TestResponse()

    assert.deepEqual(createHTTPWire(undefined, undefined), undefined)
    assert.deepEqual(createHTTPWire(req, undefined), { request: req })
    assert.deepEqual(createHTTPWire(undefined, res), { response: res })
    assert.deepEqual(createHTTPWire(req, res), { request: req, response: res })
  })

  test('wireHTTP skips routes without metadata', () => {
    const warnings: string[] = []
    const originalWarn = console.warn
    console.warn = (message: string) => {
      warnings.push(message)
    }

    try {
      wireHTTP({
        route: '/missing',
        method: 'get',
        func: { func: async () => ({ ok: true }) },
      })
    } finally {
      console.warn = originalWarn
    }

    assert.equal(
      pikkuState(null, 'http', 'routes').get('get')?.has('/missing') ?? false,
      false
    )
    assert.match(warnings[0] || '', /Skipping HTTP route 'GET \/missing'/)
  })

  test('wireHTTP registers route functions when metadata exists', () => {
    setRouteMeta('/registered')

    wireHTTP({
      route: '/registered',
      method: 'get',
      func: { func: async () => ({ ok: true }) },
    })

    httpRouter.initialize()

    assert.equal(
      pikkuState(null, 'http', 'routes').get('get')?.has('/registered'),
      true
    )
  })

  test('fetchData handles OPTIONS preflight through global middleware', async () => {
    const request = new TestRequest('/anything', 'options')
    const response = new TestResponse()
    const execution: string[] = []

    addHTTPMiddleware('*', [
      async (_services, _wire, next) => {
        execution.push('global')
        await next?.()
      },
    ])

    await fetchData(request, response)

    assert.equal(response.statusCode, 204)
    assert.equal(response.jsonBody, undefined)
    assert.deepEqual(execution, ['global'])
  })

  test('fetchData ignores an inbound traceparent unless the deployment opts in', async () => {
    const inbound = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
    setRouteMeta('/traced')
    let seen: any
    const func = async (_services: any, _data: any, wire: any) => {
      seen = { traceId: wire.traceId, trace: wire.trace }
      return { ok: true }
    }
    addFunction('pikku_func_name', { func })
    wireHTTP({ route: '/traced', method: 'get', auth: false, func: { func } })
    httpRouter.initialize()
    const request = () => {
      const req = new TestRequest('/traced', 'get')
      req.setHeaders({ traceparent: inbound })
      return req
    }

    await fetchData(request(), new TestResponse())
    assert.match(seen.traceId, /^[0-9a-f]{32}$/)
    assert.notEqual(seen.traceId, '4bf92f3577b34da6a3ce929d0e0e4736')
    assert.equal(seen.trace.traceId, seen.traceId)
    assert.equal(seen.trace.parentSpanId, undefined)

    await fetchData(request(), new TestResponse(), {
      trustInboundTraceparent: true,
    })
    assert.equal(seen.traceId, '4bf92f3577b34da6a3ce929d0e0e4736')
    assert.equal(seen.trace.parentSpanId, '00f067aa0ba902b7')
  })

  test('fetchData keeps what a route wrote when it returns undefined', async () => {
    setRouteMeta('/handshake')
    addFunction('pikku_func_name', {
      func: async (_services: any, _data: any, { http }: any) => {
        http.response.json({ challenge: 'abc' })
      },
    })
    wireHTTP({
      route: '/handshake',
      method: 'get',
      auth: false,
      func: {
        func: async (_services: any, _data: any, { http }: any) => {
          http.response.json({ challenge: 'abc' })
        },
      },
    })
    httpRouter.initialize()

    const request = new TestRequest('/handshake', 'get')
    const response = new TestResponse()

    await fetchData(request, response)

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.jsonBody, { challenge: 'abc' })
  })

  test('fetchData keeps a redirect status when the route returns undefined', async () => {
    setRouteMeta('/redirect')
    addFunction('pikku_func_name', {
      func: async (_services: any, _data: any, { http }: any) => {
        http?.response?.redirect('https://example.com/done', 302)
      },
    })
    wireHTTP({
      route: '/redirect',
      method: 'get',
      auth: false,
      func: {
        func: async (_services: any, _data: any, { http }: any) => {
          http?.response?.redirect('https://example.com/done', 302)
        },
      },
    })
    httpRouter.initialize()

    const request = new TestRequest('/redirect', 'get')
    const response = new TestResponse()

    await fetchData(request, response)

    assert.equal(response.statusCode, 302)
    assert.equal(
      response.headersMap.get('Location'),
      'https://example.com/done'
    )
  })

  test('fetchData keeps a status the route set alongside a body', async () => {
    setRouteMeta('/created')
    addFunction('pikku_func_name', {
      func: async (_services: any, _data: any, { http }: any) => {
        http?.response?.status(201)
        return { id: 'thing-1' }
      },
    })
    wireHTTP({
      route: '/created',
      method: 'get',
      auth: false,
      func: {
        func: async (_services: any, _data: any, { http }: any) => {
          http?.response?.status(201)
          return { id: 'thing-1' }
        },
      },
    })
    httpRouter.initialize()

    const request = new TestRequest('/created', 'get')
    const response = new TestResponse()

    await fetchData(request, response)

    assert.equal(response.statusCode, 201)
    assert.deepEqual(response.jsonBody, { id: 'thing-1' })
  })

  test('fetchData writes binary responses when returnsJSON is false', async () => {
    setRouteMeta('/binary')
    wireHTTP({
      route: '/binary',
      method: 'get',
      auth: false,
      returnsJSON: false,
      func: { func: async () => 'raw-body' },
    })
    httpRouter.initialize()

    const request = new TestRequest('/binary', 'get')
    const response = new TestResponse()

    await fetchData(request, response)

    assert.equal(response.bufferBody, 'raw-body')
    assert.equal(response.jsonBody, undefined)
  })

  test('HTTP middleware observes a returned error Response before the body is written', async () => {
    setRouteMeta('/unavailable')
    let observed: number | undefined
    const captureStatus: CorePikkuMiddleware = async (_, wire, next) => {
      await next()
      observed = wire.http?.response?.statusCode
    }
    wireHTTP({
      route: '/unavailable',
      method: 'get',
      auth: false,
      middleware: [captureStatus],
      func: { func: async () => new Response('unavailable', { status: 503 }) },
    })
    httpRouter.initialize()

    const result = await pikkuFetch(
      new Request('https://example.com/unavailable')
    )
    const response = result.toResponse()
    assert.equal(observed, 503)
    assert.equal(response.status, 503)
    assert.equal(await response.text(), 'unavailable')
  })

  test('fetchData applies native Response results', async () => {
    setRouteMeta('/native-response')
    wireHTTP({
      route: '/native-response',
      method: 'get',
      auth: false,
      func: {
        func: async () =>
          new Response('hello', {
            status: 202,
            headers: { 'content-type': 'text/plain', 'x-test': 'ok' },
          }),
      },
    })
    httpRouter.initialize()

    const result = await pikkuFetch(
      new Request('https://example.com/native-response')
    )

    const response = result.toResponse()
    assert.equal(response.status, 202)
    assert.equal(await response.text(), 'hello')
    assert.equal(response.headers.get('x-test'), 'ok')
  })

  test('fetchData configures SSE mode and streams through channel.send', async () => {
    setRouteMeta('/sse', 'get', { sse: true })
    wireHTTP({
      route: '/sse',
      method: 'get',
      sse: true,
      auth: false,
      func: {
        func: async (_services, _data, wire) => {
          await wire.channel.send({ hello: 'world' })
          await wire.channel.close()
        },
      },
    })
    httpRouter.initialize()

    const request = new TestRequest('/sse', 'get')
    request.setData({ open: true })
    const response = new TestResponse()

    await fetchData(request, response)

    assert.equal(response.mode, 'stream')
    assert.equal(response.headersMap.get('Content-Type'), 'text/event-stream')
    assert.equal(response.headersMap.get('Cache-Control'), 'no-cache')
    assert.equal(response.closed, true)
    assert.equal(response.bufferBody, JSON.stringify({ hello: 'world' }))
  })

  test('binary data sent on a stream reaches the response as its text', async () => {
    setRouteMeta('/sse-binary', 'get', { sse: true })
    const bytes = new TextEncoder().encode('é')
    wireHTTP({
      route: '/sse-binary',
      method: 'get',
      sse: true,
      auth: false,
      func: {
        func: async (_services, _data, wire) => {
          await wire.channel.sendBinary(bytes)
          await wire.channel.sendBinary(bytes.slice().buffer)
          await wire.channel.send(bytes)
          await wire.channel.close()
        },
      },
    })
    httpRouter.initialize()

    const response = new TestResponse()
    await fetchData(new TestRequest('/sse-binary', 'get'), response)

    assert.deepEqual(response.frames, ['é', 'é', 'é'])
  })

  test('a failed pikku-protocol stream ends with error and done frames', async () => {
    setRouteMeta('/sse-error', 'get', { sse: true })
    wireHTTP({
      route: '/sse-error',
      method: 'get',
      sse: true,
      auth: false,
      func: {
        func: async () => {
          throw new NotFoundError('nope')
        },
      },
    })
    httpRouter.initialize()

    const response = new TestResponse()
    await fetchData(new TestRequest('/sse-error', 'get'), response)

    assert.deepEqual(
      response.frames.map((f) => JSON.parse(f as string)),
      [
        {
          type: 'error',
          errorText: 'The server cannot find the requested resource.',
        },
        { type: 'done' },
      ]
    )
  })

  test('a failed agui-protocol stream ends with a single RUN_ERROR frame', async () => {
    setRouteMeta('/sse-agui-error', 'get', { sse: true })
    wireHTTP({
      route: '/sse-agui-error',
      method: 'get',
      sse: true,
      streamProtocol: 'agui',
      auth: false,
      func: {
        func: async () => {
          throw new NotFoundError('nope')
        },
      },
    })
    httpRouter.initialize()

    const response = new TestResponse()
    await fetchData(new TestRequest('/sse-agui-error', 'get'), response)

    assert.deepEqual(
      response.frames.map((f) => JSON.parse(f as string)),
      [
        {
          type: 'RUN_ERROR',
          message: 'The server cannot find the requested resource.',
        },
      ]
    )
  })

  test('an SSE stream that is not a subscribe function opens without any hub', async () => {
    setRouteMeta('/sse-no-hub', 'get', { sse: true })
    wireHTTP({
      route: '/sse-no-hub',
      method: 'get',
      sse: true,
      auth: false,
      func: {
        func: async (_services, _data, wire) => {
          await wire.channel.send({ hello: 'world' })
        },
      },
    })
    httpRouter.initialize()

    const request = new TestRequest('/sse-no-hub', 'get')
    request.setData({ open: true })
    const response = new TestResponse()

    await fetchData(request, response)

    assert.equal(response.mode, 'stream')
    assert.equal(response.bufferBody, JSON.stringify({ hello: 'world' }))
  })
})
