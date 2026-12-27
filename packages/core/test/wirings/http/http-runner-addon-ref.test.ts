import { test, describe, beforeEach } from 'node:test'
import * as assert from 'assert'
import {
  addHTTPMiddleware,
  fetch,
  wireHTTP,
} from '../../../src/wirings/http/http-runner.js'
import {
  addTagMiddleware,
  clearMiddlewareCache,
} from '../../../src/middleware-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { ForbiddenError } from '../../../src/errors/errors.js'
import { addSchema } from '../../../src/schema/index.js'
import { addFunction } from '../../../src/function/function-runner.js'
import { addGlobalRateLimiter } from '../../../src/rate-limit/rate-limit-runner.js'
import { InMemoryRateLimitService } from '../../../src/services/in-memory-rate-limit-service.js'
import { PikkuMockRequest } from '../channel/local/local-channel-runner.test.js'
import { httpRouter } from '../../../src/wirings/http/routers/http-router.js'
import type {
  CoreHTTPFunctionWiring,
  HTTPMethod,
} from '../../../src/wirings/http/http.types.js'

const ADDON_PACKAGE = '@acme/addon'
const ADDON_NAMESPACE = 'ext'
const TARGET = `${ADDON_NAMESPACE}:greet`

class ParamsRequest extends PikkuMockRequest {
  override async data() {
    return this.params()
  }
  override header(): string | null {
    return null
  }
}

const registerAddon = (
  sessionless = true,
  inputSchemaName: string | null = null,
  scopes?: string[],
  tags?: string[]
) => {
  pikkuState(null, 'addons', 'packages').set(ADDON_NAMESPACE, {
    package: ADDON_PACKAGE,
    ...(scopes && { scopes }),
    ...(tags && { tags }),
  } as never)
  pikkuState(ADDON_PACKAGE, 'function', 'meta', {
    greet: {
      pikkuFuncId: 'greet',
      name: 'greet',
      sessionless,
      inputSchemaName,
      outputSchemaName: null,
      inputs: [],
      outputs: [],
      services: { optimized: false, services: [] },
    },
  } as never)
}

const emptyHTTPMeta = () => ({
  get: {},
  post: {},
  delete: {},
  patch: {},
  head: {},
  put: {},
  options: {},
})

const setRouteMeta = (
  route: string,
  method: HTTPMethod,
  extra: Record<string, unknown> = {}
) => {
  const meta = pikkuState(null, 'http', 'meta')
  meta[method][route] = {
    pikkuFuncId: TARGET,
    route,
    method,
    ...extra,
  }
}

describe('http routes wired with ref() to an addon function', () => {
  beforeEach(() => {
    resetPikkuState()
    httpRouter.reset()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    } as never)
    pikkuState(null, 'package', 'factories', {
      createWireServices: async () => ({}),
    } as never)
    pikkuState(null, 'http', 'meta', emptyHTTPMeta() as never)
  })

  test('resolves the namespaced target through the addon package', async () => {
    registerAddon()
    setRouteMeta('/addon/greet', 'get', { auth: false })

    wireHTTP({
      route: '/addon/greet',
      method: 'get',
      auth: false,
      func: { func: async () => ({ message: 'hello' }) },
    } as CoreHTTPFunctionWiring<unknown, unknown, string>)
    httpRouter.initialize()

    const response = await fetch(new ParamsRequest('/addon/greet', 'get'))

    assert.strictEqual(response.status, 200)
    assert.deepStrictEqual(await response.json(), { message: 'hello' })
  })

  test('serves the same addon function at two routes with different params', async () => {
    registerAddon()
    setRouteMeta('/addon/greet/:id', 'get', { auth: false, params: ['id'] })
    setRouteMeta('/addon/greet-all', 'get', { auth: false })

    const seen: unknown[] = []
    const proxy = {
      func: async (_services: never, data: unknown) => {
        seen.push(data)
        return data
      },
    }

    wireHTTP({
      route: '/addon/greet/:id',
      method: 'get',
      auth: false,
      func: proxy,
    } as unknown as CoreHTTPFunctionWiring<unknown, unknown, string>)
    wireHTTP({
      route: '/addon/greet-all',
      method: 'get',
      auth: false,
      func: proxy,
    } as unknown as CoreHTTPFunctionWiring<unknown, unknown, string>)
    httpRouter.initialize()

    const withParam = await fetch(new ParamsRequest('/addon/greet/42', 'get'))
    const withoutParam = await fetch(
      new ParamsRequest('/addon/greet-all', 'get')
    )

    assert.deepStrictEqual(await withParam.json(), { id: '42' })
    assert.deepStrictEqual(await withoutParam.json(), {})
    assert.deepEqual(seen, [{ id: '42' }, {}])
  })

  /**
   * The addon registers its schemas in its own package state, and the name the
   * runner validates against comes from the addon's metadata. Resolving the
   * target's metadata by namespace while still reading the schema registry of
   * the wire's package looks the name up under 'main', where the addon never
   * put it — the route then answers 500 for every input it was given.
   */
  test("validates input against the addon package's schema registry", async () => {
    registerAddon(true, 'GreetInput')
    addSchema(
      'GreetInput',
      { type: 'object', properties: { id: { type: 'string' } } },
      ADDON_PACKAGE
    )
    setRouteMeta('/addon/greet-schema/:id', 'get', {
      auth: false,
      params: ['id'],
    })

    const compiled: string[] = []
    pikkuState(null, 'package', 'singletonServices', {
      logger: { info: () => {}, warn: () => {}, error: () => {} },
      schema: {
        compileSchema: (key: string) => {
          compiled.push(key)
        },
        validateSchema: () => {},
        getSchemaKeys: () => [],
      },
    } as never)

    wireHTTP({
      route: '/addon/greet-schema/:id',
      method: 'get',
      auth: false,
      func: { func: async (_s: never, data: unknown) => data },
    } as unknown as CoreHTTPFunctionWiring<unknown, unknown, string>)
    httpRouter.initialize()

    const response = await fetch(
      new ParamsRequest('/addon/greet-schema/42', 'get')
    )

    assert.strictEqual(response.status, 200)
    assert.deepStrictEqual(await response.json(), { id: '42' })
    assert.deepStrictEqual(compiled.length > 0, true)
  })

  test("runs the consuming app's middleware, not the addon package's", async () => {
    registerAddon()
    setRouteMeta('/addon/greet-mw', 'get', {
      auth: false,
      middleware: [{ type: 'http', route: '*' }],
    })

    const ran: string[] = []
    addHTTPMiddleware('*', [
      async (_services, _wire, next) => {
        ran.push('app')
        await next()
      },
    ] as never)
    addHTTPMiddleware(
      '*',
      [
        async (_services: never, _wire: never, next: () => Promise<void>) => {
          ran.push('addon')
          await next()
        },
      ] as never,
      ADDON_PACKAGE
    )

    wireHTTP({
      route: '/addon/greet-mw',
      method: 'get',
      auth: false,
      func: { func: async () => ({ message: 'hello' }) },
    } as CoreHTTPFunctionWiring<unknown, unknown, string>)
    httpRouter.initialize()

    const response = await fetch(new ParamsRequest('/addon/greet-mw', 'get'))

    assert.strictEqual(response.status, 200)
    assert.deepStrictEqual(ran, ['app'])
  })

  test('honours the addon function metadata when a session is required', async () => {
    registerAddon(false)
    setRouteMeta('/addon/greet', 'get')

    wireHTTP({
      route: '/addon/greet',
      method: 'get',
      func: { func: async () => ({ message: 'hello' }) },
    } as CoreHTTPFunctionWiring<unknown, unknown, string>)
    httpRouter.initialize()

    const response = await fetch(new ParamsRequest('/addon/greet', 'get'))

    assert.strictEqual(response.status, 401)
  })

  /**
   * #1362. The console wires its SSE stream as a public route to a public
   * function — `auth: false` on both — and relies on `wireAddon({ scopes })`
   * as the floor. That floor belongs to the function's package, so it holds
   * whether or not the route's metadata names the package: `wireHTTPRoutes`
   * records it, a plain `wireHTTP({ func: ref(...) })` does not.
   */
  describe("the addon's scope floor on a public ref() route", () => {
    beforeEach(() => clearMiddlewareCache())

    const wirePublicRoute = (route: string, extra: Record<string, unknown>) => {
      registerAddon(true, null, ['pikku:console'])
      setRouteMeta(route, 'get', {
        auth: false,
        middleware: [{ type: 'http', route: '*' }],
        ...extra,
      })
      wireHTTP({
        route,
        method: 'get',
        auth: false,
        func: { auth: false, func: async () => ({ message: 'hello' }) },
      } as CoreHTTPFunctionWiring<unknown, unknown, string>)
      httpRouter.initialize()
    }

    // A route that names the package resolves its HTTP middleware there, so
    // the stand-in session bridge is registered on both sides.
    const signIn = (scopes: string[]) => {
      const bridge = [
        async (_services: never, wire: any, next: () => Promise<void>) => {
          wire.setSession?.({ userId: 'u1', scopes })
          await next()
        },
      ] as never
      addHTTPMiddleware('*', bridge)
      addHTTPMiddleware('*', bridge, ADDON_PACKAGE)
    }

    for (const [label, extra, route] of [
      [
        'when the route names the package',
        { packageName: ADDON_PACKAGE },
        '/addon/named-stream',
      ],
      ['when the route does not', {}, '/addon/unnamed-stream'],
    ] as const) {
      test(`refuses a caller with no session ${label}`, async () => {
        wirePublicRoute(route, extra)

        const response = await fetch(new ParamsRequest(route, 'get'))

        assert.strictEqual(response.status, 403)
      })

      test(`refuses a session without the scope ${label}`, async () => {
        signIn(['other'])
        wirePublicRoute(route, extra)

        const response = await fetch(new ParamsRequest(route, 'get'))

        assert.strictEqual(response.status, 403)
      })

      test(`serves a session holding the scope ${label}`, async () => {
        signIn(['pikku:console'])
        wirePublicRoute(route, extra)

        const response = await fetch(new ParamsRequest(route, 'get'))

        assert.strictEqual(response.status, 200)
      })
    }
  })

  test("applies the app's middleware for the addon's wireAddon tags", async () => {
    registerAddon(true, null, undefined, ['audited'])
    setRouteMeta('/addon/greet-tagged', 'get', { auth: false })
    const ran: string[] = []
    addTagMiddleware('audited', [
      async (_services, _wire, next) => {
        ran.push('audited')
        await next()
      },
    ])

    wireHTTP({
      route: '/addon/greet-tagged',
      method: 'get',
      auth: false,
      func: { func: async () => ({ message: 'hello' }) },
    } as CoreHTTPFunctionWiring<unknown, unknown, string>)
    httpRouter.initialize()

    const response = await fetch(
      new ParamsRequest('/addon/greet-tagged', 'get')
    )

    assert.strictEqual(response.status, 200)
    assert.deepStrictEqual(ran, ['audited'])
  })

  // See `a-mounted-addon-route-keeps-the-app-middleware.md`. A mounted contract
  // route carries the addon's package, unlike a `ref()` route.
  test("a mounted contract route runs the app's HTTP and tag groups, with the app's services", async () => {
    registerAddon()
    const app = pikkuState(null, 'package', 'singletonServices')
    pikkuState(ADDON_PACKAGE, 'package', 'factories', {
      createSingletonServices: async (_config: unknown, parent: object) => ({
        ...parent,
      }),
    } as never)
    setRouteMeta('/ext/greet', 'get', {
      auth: false,
      packageName: ADDON_PACKAGE,
      middleware: [
        { type: 'http', route: '*' },
        { type: 'tag', tag: 'greetings' },
      ],
    })
    const ran: string[] = []
    const record =
      (name: string) =>
      async (services: unknown, _wire: unknown, next: () => Promise<void>) => {
        ran.push(`${name}:${services === app ? 'app' : 'addon'}`)
        await next()
      }
    addHTTPMiddleware('*', [record('http')])
    addTagMiddleware('greetings', [record('tag')])
    addTagMiddleware('greetings', [record('own')], ADDON_PACKAGE)
    addFunction(
      'greet',
      { func: async () => ({ message: 'hello' }) } as never,
      ADDON_PACKAGE
    )
    wireHTTP({
      route: '/ext/greet',
      method: 'get',
      auth: false,
      func: { func: async () => ({ message: 'hello' }) },
    } as CoreHTTPFunctionWiring<unknown, unknown, string>)
    httpRouter.initialize()

    const response = await fetch(new ParamsRequest('/ext/greet', 'get'))

    assert.strictEqual(response.status, 200)
    assert.deepStrictEqual(ran, ['http:app', 'tag:app', 'own:addon'])
  })

  test("a mounted contract route is refused by the app's own middleware", async () => {
    registerAddon()
    setRouteMeta('/ext/greet', 'get', {
      auth: false,
      packageName: ADDON_PACKAGE,
      middleware: [{ type: 'http', route: '*' }],
    })
    let ran = false
    const greet = {
      func: async () => {
        ran = true
      },
    }
    addFunction('greet', greet as never, ADDON_PACKAGE)
    let blocked = true
    addHTTPMiddleware('*', [
      async (_services, _wire, next) => {
        if (blocked) throw new ForbiddenError()
        await next()
      },
    ])
    wireHTTP({
      route: '/ext/greet',
      method: 'get',
      auth: false,
      func: greet,
    } as CoreHTTPFunctionWiring<unknown, unknown, string>)
    httpRouter.initialize()

    const response = await fetch(new ParamsRequest('/ext/greet', 'get'))

    assert.strictEqual(response.status, 403)
    assert.strictEqual(ran, false)

    blocked = false
    await fetch(new ParamsRequest('/ext/greet', 'get'))
    assert.strictEqual(ran, true)
  })

  describe('rate limits', () => {
    const wireRef = () => {
      pikkuState(null, 'package', 'singletonServices', {
        logger: { info: () => {}, warn: () => {}, error: () => {} },
        rateLimitService: new InMemoryRateLimitService(),
      } as never)
      setRouteMeta('/addon/greet', 'get', { auth: false })
      // A `ref('ns:fn')` wiring carries no function of its own.
      wireHTTP({
        route: '/addon/greet',
        method: 'get',
        auth: false,
      } as unknown as CoreHTTPFunctionWiring<unknown, unknown, string>)
      httpRouter.initialize()
    }
    const greet = async () =>
      (await fetch(new ParamsRequest('/addon/greet', 'get'))).status

    test("an addon function's own `rateLimit: false` exempts the route", async () => {
      addGlobalRateLimiter({ limit: 1, windowMs: 60_000 })
      registerAddon()
      addFunction(
        'greet',
        { func: async () => ({ message: 'hello' }), rateLimit: false } as never,
        ADDON_PACKAGE
      )
      wireRef()
      for (let i = 0; i < 3; i++) assert.strictEqual(await greet(), 200)
    })

    test("an addon function's own limit replaces the global one", async () => {
      addGlobalRateLimiter({ limit: 5, windowMs: 60_000 })
      registerAddon()
      addFunction(
        'greet',
        {
          func: async () => ({ message: 'hello' }),
          rateLimit: { limit: 1, windowMs: 60_000 },
        } as never,
        ADDON_PACKAGE
      )
      wireRef()
      assert.strictEqual(await greet(), 200)
      assert.strictEqual(await greet(), 429)
    })
  })
})
