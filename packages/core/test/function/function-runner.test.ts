import { z } from 'zod'
import { describe, test, beforeEach } from 'node:test'
import * as assert from 'node:assert'
import {
  addFunction,
  getAllFunctionNames,
  getFunctionNames,
  runPikkuFunc,
} from '../../src/function/function-runner.js'
import { addChannelMiddleware } from '../../src/channel-middleware-runner.js'
import { addGlobalPermission } from '../../src/permissions.js'
import { addTagMiddleware } from '../../src/middleware-runner.js'
import { addSchema } from '../../src/schema/index.js'
import { resetPikkuState, pikkuState } from '../../src/pikku-state.js'
import type { CoreServices } from '../../src/types/core.types.js'
import type { CorePikkuMiddleware } from '../../src/middleware/middleware.types.js'
import type { CorePermissionGroup } from '../../src/function/functions.types.js'
import { PikkuSessionService } from '../../src/services/user-session-service.js'
import {
  MissingScopeError,
  ReadonlySessionError,
} from '../../src/errors/errors.js'
import {
  createInvocationAudit,
  type AuditLog,
} from '../../src/services/audit-service.js'
import { rpcService } from '../../src/wirings/rpc/rpc-runner.js'
import { SecretAccessDeniedError } from '../../src/services/secretless.js'

beforeEach(() => {
  resetPikkuState()
})

const addTestFunction = (funcName: string, funcConfig: any) => {
  addFunction(funcName, funcConfig)
  // Convert tags to middleware metadata (tags are organizational only; they no
  // longer carry permissions in the session+function authorization model).
  const middleware = funcConfig.tags
    ? funcConfig.tags.map((tag: string) => ({ type: 'tag' as const, tag }))
    : undefined
  pikkuState(null, 'function', 'meta')[funcName] = {
    pikkuFuncId: funcName,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
    middleware,
  }
}

const mockSingletonServices = {
  logger: {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  },
} as any

const mockServices: CoreServices = {
  ...mockSingletonServices,
} as any

describe('runPikkuFunc - Integration Tests', () => {
  test('an invocation without a channel leaves middleware resolution to the first stream', async () => {
    const sent: string[] = []
    addTestFunction('stream', {
      func: async (_services, _input, wire) => wire.channel?.send('message'),
    })
    const invoke = (wire) =>
      runPikkuFunc('http', 'stream', 'stream', {
        singletonServices: mockSingletonServices,
        data: () => ({}),
        inheritedChannelMiddleware: [{ type: 'tag', tag: 'messages' }],
        wire,
      })
    await invoke({})
    addChannelMiddleware('messages', [
      async (_services, message, next) => next('wrapped ' + message),
    ])
    await invoke({
      channel: {
        send(message: string) {
          sent.push(message)
        },
      },
    })
    assert.deepStrictEqual(sent, ['wrapped message'])
  })

  test('should execute middleware in correct order: wiringTags → wiringMiddleware → funcTags → funcMiddleware', async () => {
    const executionOrder: string[] = []
    const createMiddleware = (name: string): CorePikkuMiddleware => {
      return async (services, wire, next) => {
        executionOrder.push(name)
        await next()
      }
    }

    addTagMiddleware('wiringTag', [createMiddleware('wiringTag')])
    addTagMiddleware('funcTag', [createMiddleware('funcTag')])

    addTestFunction('testFunc', {
      func: async () => {
        executionOrder.push('main')
        return 'success'
      },
      middleware: [createMiddleware('funcMiddleware')],
      tags: ['funcTag'],
    })

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'testFunc',
      {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        wireMiddleware: [createMiddleware('wiringMiddleware')],
        inheritedMiddleware: [{ type: 'tag', tag: 'wiringTag' }],
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'success')
    // Order: wireInheritedMiddleware (tags), wireMiddleware, funcInheritedMiddleware (tags), funcMiddleware
    assert.deepEqual(executionOrder, [
      'wiringTag',
      'wiringMiddleware',
      'funcTag',
      'funcMiddleware',
      'main',
    ])
  })

  test('runs global (AND) then function (OR) permissions before the handler', async () => {
    const executionOrder: string[] = []

    addGlobalPermission([
      async () => {
        executionOrder.push('globalPermission')
        return true
      },
    ])

    const funcPermissions: CorePermissionGroup = {
      permissions: [
        async () => {
          executionOrder.push('funcPermission')
          return true
        },
      ],
    }

    addTestFunction('testFunc', {
      func: async () => {
        executionOrder.push('main')
        return 'success'
      },
      permissions: funcPermissions,
    })

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'testFunc',
      {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'success')
    assert.deepEqual(executionOrder, [
      'globalPermission',
      'funcPermission',
      'main',
    ])
  })

  test('a failing global permission denies before the function permission runs', async () => {
    let funcPermissionRan = false
    addGlobalPermission([async () => false])

    addTestFunction('testFunc', {
      func: async () => 'success',
      permissions: {
        allow: [
          async () => {
            funcPermissionRan = true
            return true
          },
        ],
      },
    })

    await assert.rejects(
      runPikkuFunc('rpc', Math.random().toString(), 'testFunc', {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }),
      {
        message: 'Permission denied',
      }
    )
    assert.equal(funcPermissionRan, false)
  })

  test('a passing global permission does not satisfy a failing function permission', async () => {
    addGlobalPermission([async () => true])

    addTestFunction('testFunc', {
      func: async () => 'success',
      permissions: { admin: [async () => false] },
    })

    await assert.rejects(
      runPikkuFunc('rpc', Math.random().toString(), 'testFunc', {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }),
      {
        message: 'Permission denied',
      }
    )
  })

  test('should throw specific error for function permission failures', async () => {
    const funcPermissions: CorePermissionGroup = {
      permissions: [async () => false],
    }

    addTestFunction('testFunc', {
      func: async () => 'success',
      permissions: funcPermissions,
    })

    await assert.rejects(
      runPikkuFunc('rpc', Math.random().toString(), 'testFunc', {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }),
      {
        message: 'Permission denied',
      }
    )
  })

  test('should deduplicate middleware when same middleware appears in tags and direct', async () => {
    let executionCount = 0

    const duplicatedMiddleware: CorePikkuMiddleware = async (
      services,
      wire,
      next
    ) => {
      executionCount++
      await next()
    }

    addTagMiddleware('testTag', [duplicatedMiddleware])

    addTestFunction('testFunc', {
      func: async () => 'success',
      middleware: [duplicatedMiddleware], // Same middleware directly
      tags: ['testTag'], // Same middleware via tag
    })

    await runPikkuFunc('rpc', Math.random().toString(), 'testFunc', {
      singletonServices: mockSingletonServices,
      getAllServices: () => mockServices,
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.equal(executionCount, 1)
  })

  test('should OR function permission groups and short-circuit on the first pass', async () => {
    const executionOrder: string[] = []

    // Two groups ORed together: the first (owner) fails, the second (admin) passes.
    const permissions: CorePermissionGroup = {
      owner: [
        async () => {
          executionOrder.push('owner')
          return false
        },
      ],
      admin: [
        async () => {
          executionOrder.push('admin')
          return true
        },
      ],
    }

    addTestFunction('testFunc', {
      func: async () => {
        executionOrder.push('main')
        return 'success'
      },
      permissions,
    })

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'testFunc',
      {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'success')
    assert.deepEqual(executionOrder, ['owner', 'admin', 'main'])
  })

  test('should work without any middleware or permissions', async () => {
    addTestFunction('simpleFunc', {
      func: async () => 'simple success',
    })

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'simpleFunc',
      {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'simple success')
  })

  test('should work with only wiring-level middleware', async () => {
    const executionOrder: string[] = []

    const wiringMiddleware: CorePikkuMiddleware = async (
      services,
      wire,
      next
    ) => {
      executionOrder.push('wiringMiddleware')
      await next()
    }

    addTestFunction('testFunc', {
      func: async () => {
        executionOrder.push('main')
        return 'success'
      },
    })

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'testFunc',
      {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        wireMiddleware: [wiringMiddleware],
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'success')
    assert.deepEqual(executionOrder, ['wiringMiddleware', 'main'])
  })

  test('should work with only function-level middleware and permissions', async () => {
    const executionOrder: string[] = []

    const funcMiddleware: CorePikkuMiddleware = async (
      services,
      wire,
      next
    ) => {
      executionOrder.push('funcMiddleware')
      await next()
    }

    const funcPermissions: CorePermissionGroup = {
      permissions: [
        async () => {
          executionOrder.push('funcPermission')
          return true
        },
      ],
    }

    addTestFunction('testFunc', {
      func: async () => {
        executionOrder.push('main')
        return 'success'
      },
      middleware: [funcMiddleware],
      permissions: funcPermissions,
    })

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'testFunc',
      {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'success')
    assert.deepEqual(executionOrder, [
      'funcMiddleware',
      'funcPermission',
      'main',
    ])
  })

  /**
   * The runner installs `analytics` on every invocation, so a services
   * assertion is about everything else. Its presence is asserted once, on its
   * own.
   */
  const withoutAnalytics = (services: any) => {
    const { analytics: _analytics, ...rest } = services
    return rest
  }

  test('should pass correct parameters to function', async () => {
    let receivedServices: any
    let receivedData: any
    let receivedWire: any

    const testData = { test: 'data' }

    addTestFunction('testFunc', {
      func: async (services, data, wire) => {
        receivedServices = services
        receivedData = data
        receivedWire = wire
        return 'success'
      },
    })

    await runPikkuFunc('rpc', Math.random().toString(), 'testFunc', {
      singletonServices: mockServices,
      data: () => testData,
      auth: false,
      wire: { rpc: {} },
    })

    assert.deepEqual(withoutAnalytics(receivedServices), mockServices)
    assert.ok(receivedServices.analytics, 'every invocation can record')
    assert.equal(receivedData, testData)
    assert.ok(receivedWire.rpc)
    assert.equal(receivedWire.session, undefined)
  })

  test('should handle async createWireServices function', async () => {
    let servicesProvided: any
    const wireServices = { customService: 'value' }

    addTestFunction('testFunc', {
      func: async (services, data, wire) => {
        servicesProvided = services
        return 'success'
      },
    })

    const asyncCreateWireServices = async () => {
      await new Promise((resolve) => setTimeout(resolve, 1))
      return wireServices
    }

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'testFunc',
      {
        singletonServices: mockSingletonServices,
        createWireServices: asyncCreateWireServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'success')
    assert.deepEqual(withoutAnalytics(servicesProvided), {
      ...mockSingletonServices,
      ...wireServices,
    })
  })

  test('builds no wire services for a function marked singletonServicesOnly', async () => {
    let built = 0
    addTestFunction('singletonOnly', { func: async () => 'ok' })
    ;(
      pikkuState(null, 'function', 'meta') as any
    ).singletonOnly.singletonServicesOnly = true
    addTestFunction('usesWire', { func: async () => 'ok' })
    const createWireServices = async () => {
      built++
      throw new Error('no credential')
    }
    const run = (name: string) =>
      runPikkuFunc('rpc', name, name, {
        singletonServices: mockSingletonServices,
        createWireServices,
        data: () => ({}),
        auth: false,
        wire: {},
      })

    assert.equal(await run('singletonOnly'), 'ok')
    assert.equal(built, 0)
    await assert.rejects(run('usesWire'), { message: 'no credential' })
    assert.equal(built, 1)
  })

  test('dispatch follows replacement metadata and live wire factories', async () => {
    addTestFunction('planned', {
      func: async (services: { label?: string }) => services.label,
    })
    const meta = pikkuState(null, 'function', 'meta')
    const original = meta.planned!
    meta.planned = { ...original, singletonServicesOnly: true }
    let built = 0
    const invoke = (label: string) =>
      runPikkuFunc('rpc', 'planned', 'planned', {
        singletonServices: mockSingletonServices,
        createWireServices: async () => {
          built++
          return { label }
        },
        auth: false,
        data: () => ({}),
        wire: {},
      })

    assert.equal(await invoke('unused'), undefined)
    assert.equal(built, 0)
    meta.planned = original
    assert.equal(await invoke('one'), 'one')
    assert.equal(await invoke('two'), 'two')
    original.singletonServicesOnly = true
    assert.equal(await invoke('unused'), undefined)
    assert.equal(built, 2)
  })

  test('a warm function still enforces a global permission added later', async () => {
    let calls = 0
    addTestFunction('planned', { func: async () => ++calls })
    const invoke = () =>
      runPikkuFunc('rpc', 'planned', 'planned', {
        singletonServices: mockSingletonServices,
        auth: false,
        data: () => ({}),
        wire: {},
      })
    assert.equal(await invoke(), 1)
    addGlobalPermission([async () => false])
    await assert.rejects(invoke(), { message: 'Permission denied' })
    assert.equal(calls, 1)
  })

  test('an addon whose per-call service is typed as a singleton still gets it', async () => {
    const pkg = '@acme/addon-mistyped'
    let built = 0
    pikkuState(pkg, 'package', 'factories', {
      createWireServices: async () => {
        built++
        return { api: 'made for this call' }
      },
    } as any)
    const add = (name: string, services: string[]) => {
      addFunction(name, { func: async (s: any) => s.api ?? 'none' }, pkg)
      pikkuState(pkg, 'function', 'meta')[name] = {
        pikkuFuncId: name,
        sessionless: true,
        singletonServicesOnly: true,
        services: { optimized: true, services },
      } as any
    }
    add('mistyped', ['api'])
    // `tracer` is a service the app may not have.
    add('really', ['logger', 'analytics', 'tracer'])
    const run = (name: string) =>
      runPikkuFunc('rpc', name, name, {
        singletonServices: mockSingletonServices,
        packageName: pkg,
        data: () => ({}),
        wire: {},
      })

    assert.equal(await run('mistyped'), 'made for this call')
    assert.equal(built, 1)
    assert.equal(await run('really'), 'none')
    assert.equal(built, 1)
  })

  test('does not close a service the factory was handed', async () => {
    let handedClosed = 0
    let ownClosed = 0
    const connection = { close: async () => void handedClosed++ }
    addTestFunction('passThrough', { func: async () => 'ok' })

    await runPikkuFunc('channel', 'passThrough', 'passThrough', {
      singletonServices: { ...mockSingletonServices, connection } as any,
      createWireServices: async (singletons: any) => ({
        connection: singletons.connection,
        own: { close: async () => void ownClosed++ },
      }),
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.equal(handedClosed, 0)
    assert.equal(ownClosed, 1)
  })

  test('runs the input schema: transforms, refinements and nested defaults', async () => {
    const input = z.object({
      name: z.string().trim(),
      even: z.number().refine((n) => n % 2 === 0, 'must be even'),
      nested: z.object({ size: z.number().default(3) }),
    })
    addTestFunction('parsed', {
      input,
      func: async (_services: any, data: any) => data,
    })
    const run = (data: unknown) =>
      runPikkuFunc('rpc', 'parsed', 'parsed', {
        singletonServices: mockSingletonServices,
        data: () => data,
        auth: false,
        wire: {},
      })

    assert.deepEqual(await run({ name: ' a ', even: 2, nested: {} }), {
      name: 'a',
      even: 2,
      nested: { size: 3 },
    })
    await assert.rejects(run({ name: 'a', even: 3, nested: {} }), {
      name: 'UnprocessableContentError',
      message: 'even: must be even',
    })
  })

  test('the input schema alone judges the data: defaults run per call, text is not coerced for it', async () => {
    let n = 0
    const input = z.object({
      id: z.string().default(() => `id-${++n}`),
      count: z.number(),
      when: z.coerce.date(),
    })
    addTestFunction('judged', {
      input,
      func: async (_services: any, data: any) => data,
    })
    const run = (data: unknown, wireType: any = 'http') =>
      runPikkuFunc(wireType, 'judged', 'judged', {
        singletonServices: mockSingletonServices,
        data: () => data,
        coerceDataFromSchema: true,
        auth: false,
        wire: {},
      })

    const a = await run({ count: 1, when: '2026-01-02T00:00:00Z' })
    const b = await run({ count: 1, when: '2026-01-02T00:00:00Z' })
    assert.deepEqual([a.id, b.id], ['id-1', 'id-2'])
    assert.ok(a.when instanceof Date)
    // A query string carries text: a plain z.number() refuses it, z.coerce.number() is what takes it.
    await assert.rejects(run({ count: '1', when: '2026-01-02T00:00:00Z' }), {
      name: 'UnprocessableContentError',
    })
  })

  test('an rpc from a singletonServicesOnly function builds the callee its own wire services', async () => {
    pikkuState(null, 'package', 'factories', {
      createWireServices: async (_singletons: any, wire: any) => ({
        builtFor: wire.functionId,
      }),
    } as any)
    addTestFunction('forwarder', {
      func: async (_services: any, _data: any, { rpc }: any) =>
        rpc.invoke('needsWire', {}),
    })
    ;(
      pikkuState(null, 'function', 'meta') as any
    ).forwarder.singletonServicesOnly = true
    addTestFunction('needsWire', {
      func: async (services: any) => services.builtFor,
    })

    const result = await runPikkuFunc('http', 'forwarder', 'forwarder', {
      singletonServices: mockSingletonServices,
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.equal(result, 'needsWire')
  })

  test('an in-flight invocation keeps the factory selected before middleware', async () => {
    const register = (owner: string) =>
      pikkuState(null, 'package', 'factories', {
        createWireServices: async () => ({ owner }),
      })
    register('initial')
    addTestFunction('readOwner', {
      func: async ({ owner }: { owner: string }) => owner,
    })
    const invoke = () =>
      runPikkuFunc('rpc', 'readOwner', 'readOwner', {
        singletonServices: mockSingletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
        wireMiddleware: [
          async (_services, _wire, next) => {
            register('replacement')
            await next()
          },
        ],
      })
    assert.equal(await invoke(), 'initial')
    assert.equal(await invoke(), 'replacement')
  })

  test('reuses wire services the caller passes in and leaves them open', async () => {
    let built = 0
    let closed = 0
    pikkuState(null, 'package', 'factories', {
      createWireServices: async () => {
        built++
        return {}
      },
    } as any)
    addTestFunction('onMessage', {
      func: async (services: any) => services.connection,
    })

    const result = await runPikkuFunc('channel', 'onMessage', 'onMessage', {
      singletonServices: mockSingletonServices,
      wireServices: {
        connection: 'kept',
        close: async () => {
          closed++
        },
      },
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.equal(result, 'kept')
    assert.equal(built, 0)
    assert.equal(closed, 0)
  })

  test('should resolve versioned function ids to the base function and warn once', async () => {
    const warnings: string[] = []
    const singletonServices = {
      ...mockSingletonServices,
      logger: {
        ...mockSingletonServices.logger,
        warn: (message: string) => {
          warnings.push(message)
        },
      },
    } as any

    addTestFunction('versionedBase', {
      func: async () => 'resolved',
    })

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'versionedBase@v2',
      {
        singletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'resolved')
    assert.equal(warnings.length, 1)
    assert.match(
      warnings[0]!,
      /Version 'versionedBase@v2' not registered, resolved to 'versionedBase'/
    )
  })

  test('should throw when function metadata is missing', async () => {
    addFunction('metaMissing', {
      func: async () => 'ok',
    } as any)

    await assert.rejects(
      () =>
        runPikkuFunc('rpc', Math.random().toString(), 'metaMissing', {
          singletonServices: mockSingletonServices,
          data: () => ({}),
          auth: false,
          wire: {},
        }),
      {
        message: 'Function meta not found: metaMissing',
      }
    )
  })

  test('should throw when function config is missing', async () => {
    pikkuState(null, 'function', 'meta').missingConfig = {
      pikkuFuncId: 'missingConfig',
      sessionless: true,
      permissions: [],
    } as any

    await assert.rejects(
      () =>
        runPikkuFunc('rpc', Math.random().toString(), 'missingConfig', {
          singletonServices: mockSingletonServices,
          data: () => ({}),
          auth: false,
          wire: {},
        }),
      {
        message: 'Function not found: missingConfig',
      }
    )
  })

  test('should require a session when sessionless metadata is false', async () => {
    addTestFunction('sessionRequired', {
      func: async () => 'ok',
    })
    pikkuState(null, 'function', 'meta').sessionRequired.sessionless = false

    await assert.rejects(
      () =>
        runPikkuFunc('rpc', Math.random().toString(), 'sessionRequired', {
          singletonServices: mockSingletonServices,
          data: () => ({}),
          auth: true,
          wire: {},
        }),
      {
        message: 'Authentication required',
      }
    )
  })

  test('should warn when auth is disabled for a session-required function but still enforce session', async () => {
    const warnings: string[] = []
    const singletonServices = {
      ...mockSingletonServices,
      logger: {
        ...mockSingletonServices.logger,
        warn: (message: string) => {
          warnings.push(message)
        },
      },
    } as any

    addTestFunction('sessionRequired', {
      func: async () => 'ok',
      auth: false,
    })
    pikkuState(null, 'function', 'meta').sessionRequired.sessionless = false

    await assert.rejects(
      () =>
        runPikkuFunc('rpc', Math.random().toString(), 'sessionRequired', {
          singletonServices,
          data: () => ({}),
          auth: false,
          wire: {},
        }),
      {
        message: 'Authentication required',
      }
    )

    assert.equal(warnings.length, 1)
    assert.match(
      warnings[0]!,
      /requires a session but auth was explicitly disabled/
    )
  })

  test('should require auth when sessionless metadata is absent (undefined defaults to session-required)', async () => {
    addTestFunction('legacyAuth', {
      func: async () => 'ok',
      auth: true,
    })
    delete pikkuState(null, 'function', 'meta').legacyAuth.sessionless

    await assert.rejects(
      () =>
        runPikkuFunc('rpc', Math.random().toString(), 'legacyAuth', {
          singletonServices: mockSingletonServices,
          data: () => ({}),
          auth: false,
          wire: {},
        }),
      {
        message: 'Authentication required',
      }
    )
  })

  test('should reject readonly sessions for non-readonly functions', async () => {
    addTestFunction('readonlyBlocked', {
      func: async () => 'ok',
    })
    pikkuState(null, 'function', 'meta').readonlyBlocked.sessionless = true

    await assert.rejects(
      () =>
        runPikkuFunc('rpc', Math.random().toString(), 'readonlyBlocked', {
          singletonServices: mockSingletonServices,
          data: () => ({}),
          auth: false,
          wire: { session: { readonly: true } },
        }),
      ReadonlySessionError
    )
  })

  test('should set session helpers on the wire when a session service is provided', async () => {
    const sessionStore = {
      get: async () => undefined,
      set: async () => {},
    }
    const sessionService = new PikkuSessionService(sessionStore as any)
    const wire: any = {}
    let receivedWire: any

    addTestFunction('sessionHelpers', {
      func: async (_services: any, _data: any, innerWire: any) => {
        receivedWire = innerWire
        innerWire.setSession({ userId: 'u1' })
        return innerWire.getSession()
      },
    })

    const result = await runPikkuFunc(
      'rpc',
      Math.random().toString(),
      'sessionHelpers',
      {
        singletonServices: {
          ...mockSingletonServices,
          sessionStore,
        } as any,
        data: () => ({}),
        auth: false,
        wire,
        sessionService,
      }
    )

    assert.deepEqual(result, { userId: 'u1' })
    assert.equal(typeof receivedWire.setSession, 'function')
    assert.equal(typeof receivedWire.clearSession, 'function')
    assert.equal(typeof receivedWire.getSession, 'function')
    assert.equal(typeof receivedWire.hasSessionChanged, 'function')
  })

  test('should load session from sessionStore using pikkuUserId from the wire', async () => {
    let sessionLookups = 0
    let receivedSession: any

    addTestFunction('loadStoredSession', {
      func: async (_services: any, _data: any, wire: any) => {
        receivedSession = wire.session
        return 'ok'
      },
    })

    await runPikkuFunc('rpc', Math.random().toString(), 'loadStoredSession', {
      singletonServices: {
        ...mockSingletonServices,
        sessionStore: {
          get: async (userId: string) => {
            sessionLookups++
            assert.equal(userId, 'user-1')
            return { userId, loaded: true }
          },
        },
      } as any,
      data: () => ({}),
      auth: false,
      wire: { pikkuUserId: 'user-1' },
    })

    assert.equal(sessionLookups, 1)
    assert.deepEqual(receivedSession, { userId: 'user-1', loaded: true })
  })

  test('should expose middleware-set session to createWireServices credential lookups', async () => {
    let credentialLookups = 0
    let receivedCredential: any
    const sessionService = new PikkuSessionService<any>()

    addTestFunction('credentialWire', {
      middleware: [
        async (_services: any, wire: any, next: any) => {
          wire.setSession({ userId: 'user-1' })
          await next()
        },
      ],
      func: async (_services: any, _data: any, wire: any) => {
        return wire.getSession()
      },
    })

    await runPikkuFunc('rpc', Math.random().toString(), 'credentialWire', {
      singletonServices: {
        ...mockSingletonServices,
        credentialService: {
          getAll: async (userId: string) => {
            credentialLookups++
            assert.equal(userId, 'user-1')
            return {
              'user-oauth': { accessToken: 'token-1' },
            }
          },
        },
      } as any,
      createWireServices: async (_services: any, wire: any) => {
        receivedCredential = await wire.getCredential('user-oauth')
        return {}
      },
      data: () => ({}),
      auth: false,
      wire: {
        session: undefined,
        setSession: (session: any) => sessionService.setInitial(session),
        getSession: () => sessionService.get(),
        hasSessionChanged: () => sessionService.sessionChanged,
      } as any,
      sessionService,
    })

    assert.equal(credentialLookups, 1)
    assert.deepEqual(receivedCredential, { accessToken: 'token-1' })
  })

  /**
   * Resolution reads the declared mode from the package the function belongs
   * to, and a project's own functions belong to no package. Scoping the lookup
   * to a package name left every app-level credential undeclared, so a
   * singleton one was never loaded for a wire with no user.
   */
  test('should resolve an app-level singleton credential declared outside an addon', async () => {
    pikkuState(null, 'package', 'credentialsMeta', {
      'platform-stripe': {
        name: 'platform-stripe',
        displayName: 'Stripe',
        type: 'singleton',
      },
    })

    let receivedCredential: any

    addTestFunction('appCredential', {
      func: async () => null,
    })

    await runPikkuFunc('rpc', Math.random().toString(), 'appCredential', {
      singletonServices: {
        ...mockSingletonServices,
        credentialService: {
          get: async (name: string, userId?: string) =>
            userId ? null : { key: `platform-${name}` },
          getAll: async () => ({}),
        },
      } as any,
      createWireServices: async (_services: any, wire: any) => {
        receivedCredential = await wire.getCredential('platform-stripe')
        return {}
      },
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.deepEqual(receivedCredential, { key: 'platform-platform-stripe' })
  })

  test('should pass addon-scoped singleton services and wrap bare workflow names', async () => {
    pikkuState(null, 'addons', 'packages').set('stripe', {
      package: '@addon/stripe',
    } as any)

    const workflowCalls: unknown[][] = []
    let singletonFactoryCalls = 0
    let configFactoryCalls = 0

    pikkuState('@addon/stripe', 'package', 'factories', {
      createConfig: async () => {
        configFactoryCalls++
        return { name: 'addon-config' }
      },
      createSingletonServices: async () => {
        singletonFactoryCalls++
        return {
          logger: mockSingletonServices.logger,
          workflowService: {
            startWorkflow: async (...args: unknown[]) => {
              workflowCalls.push(args)
              return { runId: 'wf-1' }
            },
          },
        }
      },
    } as any)

    addFunction(
      'addonFunc',
      {
        func: async (services: any, _data: any) => {
          await services.workflowService.startWorkflow('chargeCustomer', {
            amount: 10,
          })
          await services.workflowService.startWorkflow('stripe:alreadyScoped', {
            amount: 20,
          })
          return 'ok'
        },
      } as any,
      '@addon/stripe'
    )
    pikkuState('@addon/stripe', 'function', 'meta').addonFunc = {
      pikkuFuncId: 'addonFunc',
      sessionless: true,
      permissions: [],
    } as any

    await runPikkuFunc('rpc', Math.random().toString(), 'addonFunc', {
      singletonServices: {
        ...mockSingletonServices,
        config: { parent: true },
        variables: {},
      } as any,
      data: () => ({}),
      auth: false,
      wire: {},
      packageName: '@addon/stripe',
    })

    assert.equal(configFactoryCalls, 1)
    assert.equal(singletonFactoryCalls, 1)
    assert.deepEqual(workflowCalls, [
      ['stripe:chargeCustomer', { amount: 10 }],
      ['stripe:alreadyScoped', { amount: 20 }],
    ])
  })

  test("a ref to an addon function is judged by the addon's own input schema", async () => {
    pikkuState(null, 'addons', 'packages').set('feeds', {
      package: '@addon/feeds',
    } as any)
    addSchema(
      'ReceiveInput',
      {
        type: 'object',
        properties: { at: { type: 'string', format: 'date-time' } },
      },
      '@addon/feeds'
    )
    addFunction(
      'receive',
      {
        func: async () => 'unused',
        input: z.object({
          at: z.iso.datetime().transform((at) => at.slice(0, 10)),
        }),
      } as any,
      '@addon/feeds'
    )
    pikkuState('@addon/feeds', 'function', 'meta').receive = {
      pikkuFuncId: 'receive',
      inputSchemaName: 'ReceiveInput',
      outputSchemaName: null,
      sessionless: true,
    } as any
    // What `ref('feeds:receive')` leaves in the app: a proxy without a schema.
    const forwarded: unknown[] = []
    const judged: unknown[] = []
    addFunction('feeds:receive', {
      func: async (_services: any, data: any) => {
        forwarded.push(data)
        return 'ok'
      },
      permissions: {
        any: async (_services: any, data: any) => {
          judged.push(data)
          return true
        },
      },
    } as any)
    const call = (data: unknown) =>
      runPikkuFunc('http', Math.random().toString(), 'feeds:receive', {
        singletonServices: mockSingletonServices,
        data: () => data,
        auth: false,
        wire: {},
        coerceDataFromSchema: true,
      })

    const at = '2026-12-26T10:00:00.000Z'
    assert.equal(await call({ at }), 'ok')
    // The addon parses what arrived itself, so it must not get parsed data.
    assert.deepEqual(forwarded, [{ at }])
    assert.deepEqual(judged, [{ at: '2026-12-26' }])
    await assert.rejects(call({ at: 'yesterday' }), {
      name: 'UnprocessableContentError',
    })
    assert.equal(forwarded.length, 1)
  })

  test('should reuse cached addon singleton services on subsequent calls', async () => {
    let singletonFactoryCalls = 0
    pikkuState('@addon/cache', 'package', 'factories', {
      createSingletonServices: async () => {
        singletonFactoryCalls++
        return {
          logger: mockSingletonServices.logger,
        }
      },
    } as any)

    addFunction(
      'cachedFunc',
      {
        func: async () => 'ok',
      } as any,
      '@addon/cache'
    )
    pikkuState('@addon/cache', 'function', 'meta').cachedFunc = {
      pikkuFuncId: 'cachedFunc',
      sessionless: true,
      permissions: [],
    } as any

    await runPikkuFunc('rpc', '1', 'cachedFunc', {
      singletonServices: mockSingletonServices,
      data: () => ({}),
      auth: false,
      wire: {},
      packageName: '@addon/cache',
    })
    await runPikkuFunc('rpc', '2', 'cachedFunc', {
      singletonServices: mockSingletonServices,
      data: () => ({}),
      auth: false,
      wire: {},
      packageName: '@addon/cache',
    })

    assert.equal(singletonFactoryCalls, 1)
  })

  test('should use addon createWireServices instead of the caller createWireServices', async () => {
    let callerCreateWireServicesUsed = false
    let addonCreateWireServicesUsed = false
    let receivedServices: any

    pikkuState('@addon/wires', 'package', 'factories', {
      createSingletonServices: async () => ({
        logger: mockSingletonServices.logger,
      }),
      createWireServices: async () => {
        addonCreateWireServicesUsed = true
        return { addonWire: true }
      },
    } as any)

    addFunction(
      'wireFunc',
      {
        func: async (services: any) => {
          receivedServices = services
          return 'ok'
        },
      } as any,
      '@addon/wires'
    )
    pikkuState('@addon/wires', 'function', 'meta').wireFunc = {
      pikkuFuncId: 'wireFunc',
      sessionless: true,
      permissions: [],
    } as any

    await runPikkuFunc('rpc', 'wire', 'wireFunc', {
      singletonServices: mockSingletonServices,
      createWireServices: async () => {
        callerCreateWireServicesUsed = true
        return { callerWire: true }
      },
      data: () => ({}),
      auth: false,
      wire: {},
      packageName: '@addon/wires',
    })

    assert.equal(callerCreateWireServicesUsed, false)
    assert.equal(addonCreateWireServicesUsed, true)
    assert.deepEqual(withoutAnalytics(receivedServices), {
      logger: mockSingletonServices.logger,
      addonWire: true,
    })
  })

  test('should lazily memoize the rpc getter on the wire', async () => {
    let receivedWire: any

    addTestFunction('rpcGetter', {
      func: async (_services: any, _data: any, wire: any) => {
        receivedWire = wire
        const rpcA = wire.rpc
        const rpcB = wire.rpc
        return rpcA === rpcB
      },
    })

    const result = await runPikkuFunc('rpc', 'rpc-getter', 'rpcGetter', {
      singletonServices: mockSingletonServices,
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.equal(result, true)
    assert.ok(receivedWire.rpc)
  })

  test('should expose resolved audit metadata on the wire for audited functions', async () => {
    let receivedAudit: any

    addTestFunction('auditedWire', {
      audit: { durability: 'transactional' },
      func: async (_services: any, _data: any, wire: any) => {
        receivedAudit = wire.audit
        return 'ok'
      },
    })

    const result = await runPikkuFunc('rpc', 'wire-audit-on', 'auditedWire', {
      singletonServices: mockSingletonServices,
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.equal(result, 'ok')
    assert.deepEqual(receivedAudit, { durability: 'transactional' })
  })

  test('should leave wire audit metadata undefined when audit is disabled', async () => {
    let receivedWire: any

    addTestFunction('plainWire', {
      func: async (_services: any, _data: any, wire: any) => {
        receivedWire = wire
        return 'ok'
      },
    })

    const result = await runPikkuFunc('rpc', 'wire-audit-off', 'plainWire', {
      singletonServices: mockSingletonServices,
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.equal(result, 'ok')
    assert.equal(receivedWire.audit, undefined)
  })

  test('should restore parent audit metadata after nested non-audited calls', async () => {
    let auditBeforeChild: any
    let auditAfterChild: any

    addTestFunction('childPlain', {
      func: async () => 'child-ok',
    })

    addTestFunction('parentAudited', {
      audit: true,
      func: async (_services: any, _data: any, wire: any) => {
        auditBeforeChild = wire.audit
        await runPikkuFunc('rpc', 'nested-child-wire', 'childPlain', {
          singletonServices: mockSingletonServices,
          data: () => ({}),
          auth: false,
          wire,
        })
        auditAfterChild = wire.audit
        return 'parent-ok'
      },
    })

    const result = await runPikkuFunc(
      'rpc',
      'nested-parent-wire',
      'parentAudited',
      {
        singletonServices: mockSingletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'parent-ok')
    assert.deepEqual(auditBeforeChild, { durability: 'best-effort' })
    assert.deepEqual(auditAfterChild, { durability: 'best-effort' })
  })

  test('should preserve parent audit metadata across rpc sub-calls to non-audited functions', async () => {
    let parentAuditBeforeChild: any
    let parentAuditAfterChild: any
    let parentFunctionIdBeforeChild: any
    let parentFunctionIdAfterChild: any
    let childAudit: any
    let childFunctionId: any

    addTestFunction('rpcChildPlain', {
      func: async (_services: any, _data: any, wire: any) => {
        childAudit = wire.audit
        childFunctionId = wire.functionId
        return 'child-ok'
      },
    })

    addTestFunction('rpcParentAudited', {
      audit: true,
      func: async (_services: any, _data: any, wire: any) => {
        parentAuditBeforeChild = wire.audit
        parentFunctionIdBeforeChild = wire.functionId
        const childResult = await wire.rpc.invoke('rpcChildPlain', {})
        parentAuditAfterChild = wire.audit
        parentFunctionIdAfterChild = wire.functionId
        return childResult
      },
    })

    const result = await runPikkuFunc(
      'rpc',
      'rpc-parent-wire',
      'rpcParentAudited',
      {
        singletonServices: mockSingletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'child-ok')
    assert.deepEqual(parentAuditBeforeChild, { durability: 'best-effort' })
    assert.deepEqual(parentAuditAfterChild, { durability: 'best-effort' })
    assert.equal(parentFunctionIdBeforeChild, 'rpcParentAudited')
    assert.equal(parentFunctionIdAfterChild, 'rpcParentAudited')
    assert.equal(childAudit, undefined)
    assert.equal(childFunctionId, 'rpcChildPlain')
  })

  test('should bind audited rpc sub-calls to the child invocation context', async () => {
    let parentAuditBeforeChild: any
    let parentAuditAfterChild: any
    let parentFunctionIdAfterChild: any
    let childAudit: any
    let childFunctionId: any

    addTestFunction('rpcChildAudited', {
      audit: { durability: 'transactional' },
      func: async (_services: any, _data: any, wire: any) => {
        childAudit = wire.audit
        childFunctionId = wire.functionId
        return 'child-audited-ok'
      },
    })

    addTestFunction('rpcParentAuditedChild', {
      audit: true,
      func: async (_services: any, _data: any, wire: any) => {
        parentAuditBeforeChild = wire.audit
        const childResult = await wire.rpc.invoke('rpcChildAudited', {})
        parentAuditAfterChild = wire.audit
        parentFunctionIdAfterChild = wire.functionId
        return childResult
      },
    })

    const result = await runPikkuFunc(
      'rpc',
      'rpc-parent-child-audit-wire',
      'rpcParentAuditedChild',
      {
        singletonServices: mockSingletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'child-audited-ok')
    assert.deepEqual(parentAuditBeforeChild, { durability: 'best-effort' })
    assert.deepEqual(parentAuditAfterChild, { durability: 'best-effort' })
    assert.equal(parentFunctionIdAfterChild, 'rpcParentAuditedChild')
    assert.deepEqual(childAudit, { durability: 'transactional' })
    assert.equal(childFunctionId, 'rpcChildAudited')
  })

  test('should audit writes from an audited function invoked via exposed rpc (stale outer auditLog)', async () => {
    // Repro of the exposed-RPC HTTP path: the generated rpcCaller has no
    // audit config, and createWireServices builds auditLog on ITS wire —
    // the audited inner function must not inherit that disabled instance.
    const events: any[] = []
    const singletonServices = {
      ...mockSingletonServices,
      audit: { audit: async (event: any) => events.push(event) },
    }

    addTestFunction('auditedInner', {
      audit: true,
      func: async (services: any) => {
        await services.auditLog.write({
          type: 'booking.update',
          source: 'explicit',
        })
        return 'inner-ok'
      },
    })

    addTestFunction('rpcCallerLike', {
      func: async (_services: any, _data: any, wire: any) => {
        return wire.rpc.invoke('auditedInner', {})
      },
    })

    const result = await runPikkuFunc(
      'http',
      'exposed-rpc-route',
      'rpcCallerLike',
      {
        singletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
        createWireServices: async (services: any, wire: any) => ({
          auditLog: createInvocationAudit(services.audit, wire),
        }),
      }
    )

    assert.equal(result, 'inner-ok')
    assert.equal(events.length, 1)
    assert.equal(events[0].type, 'booking.update')
    assert.equal(events[0].functionId, 'auditedInner')
  })

  // `auditLog` is declared on the core singleton services, so a function whose
  // other services are all singletons is marked singleton-only and skips
  // createWireServices. With no audit config of its own it was then handed no
  // auditLog at all, and `auditLog.write(...)` threw a 500.
  test('a singleton-only function with no audit config still gets an auditLog', async () => {
    const singletonServices = {
      ...mockSingletonServices,
      audit: { audit: async () => {} },
    }
    let seen: unknown
    addTestFunction('singletonOnlyWriter', {
      func: async (services: any) => {
        seen = services.auditLog
        await services.auditLog.write({ type: 'job.raise', source: 'explicit' })
        return 'ok'
      },
    })
    pikkuState(
      null,
      'function',
      'meta'
    ).singletonOnlyWriter!.singletonServicesOnly = true

    const result = await runPikkuFunc('http', 'route', 'singletonOnlyWriter', {
      singletonServices,
      data: () => ({}),
      auth: false,
      wire: {},
    })

    assert.equal(result, 'ok')
    assert.ok(seen, 'auditLog was not injected')
  })

  test('should give an audited rpc sub-call its own audit buffer with child attribution', async () => {
    const events: any[] = []
    const singletonServices = {
      ...mockSingletonServices,
      audit: { audit: async (event: any) => events.push(event) },
    }

    addTestFunction('auditedChildWriter', {
      audit: true,
      func: async (services: any) => {
        await services.auditLog.write({
          type: 'child.event',
          source: 'explicit',
        })
        return 'child-ok'
      },
    })

    addTestFunction('auditedParentWriter', {
      audit: true,
      func: async (services: any, _data: any, wire: any) => {
        await services.auditLog.write({
          type: 'parent.event',
          source: 'explicit',
        })
        return wire.rpc.invoke('auditedChildWriter', {})
      },
    })

    const result = await runPikkuFunc(
      'rpc',
      'audited-parent-child',
      'auditedParentWriter',
      {
        singletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'child-ok')
    const byType = Object.fromEntries(events.map((e) => [e.type, e.functionId]))
    assert.equal(byType['parent.event'], 'auditedParentWriter')
    assert.equal(byType['child.event'], 'auditedChildWriter')
  })

  test('an unaudited handler cannot write to an enabled audit log on a reused wire', async () => {
    const written: string[] = []
    const warnings: string[] = []
    const singletonServices = {
      ...mockSingletonServices,
      logger: {
        ...mockSingletonServices.logger,
        warn: (message: string) => {
          warnings.push(message)
        },
      },
      audit: {
        audit: async (event: { type: string }) => {
          written.push(event.type)
        },
      },
    }
    const auditLog = createInvocationAudit(singletonServices.audit, {
      rpc: rpcService.getContextRPCService(singletonServices, {}),
      getCredential: () => null,
      getCredentials: () => ({}),
      functionId: 'connection',
      audit: { durability: 'best-effort' },
    })
    await auditLog.write({ type: 'opened', source: 'explicit' })
    addTestFunction('unauditedMessage', {
      func: async (services: { auditLog: AuditLog }) => {
        await services.auditLog.write({ type: 'ignored', source: 'explicit' })
        await services.auditLog.write({
          type: 'also.ignored',
          source: 'explicit',
        })
      },
    })
    await runPikkuFunc('channel', 'message', 'unauditedMessage', {
      singletonServices,
      wireServices: { auditLog },
      data: () => ({}),
      auth: false,
      wire: {},
    })
    assert.deepEqual(written, [])
    await auditLog.write({ type: 'finished', source: 'explicit' })
    await auditLog.close()
    assert.deepEqual(written, ['opened', 'finished'])
    assert.equal(warnings.length, 1)
    assert.match(warnings[0]!, /unauditedMessage/)
  })

  test('should warn via the singleton logger when audit writes are dropped', async () => {
    const warnings: any[] = []
    const singletonServices = {
      ...mockSingletonServices,
      logger: {
        ...mockSingletonServices.logger,
        warn: (msg: any) => warnings.push(msg),
      },
      audit: { audit: async () => {} },
    }

    addTestFunction('unauditedWriter', {
      func: async (services: any) => {
        await services.auditLog.write({
          type: 'dropped.event',
          source: 'explicit',
        })
        return 'ok'
      },
    })

    const result = await runPikkuFunc(
      'rpc',
      'unaudited-writer',
      'unauditedWriter',
      {
        singletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
        createWireServices: async (services: any, wire: any) => ({
          auditLog: createInvocationAudit(
            services.audit,
            wire,
            services.logger
          ),
        }),
      }
    )

    assert.equal(result, 'ok')
    assert.equal(warnings.length, 1)
    assert.match(String(warnings[0]), /dropped/)
    assert.match(String(warnings[0]), /unauditedWriter/)
  })

  test('should expose the resolved base function id after version fallback', async () => {
    let receivedFunctionId: any

    addTestFunction('versionedBase', {
      audit: true,
      func: async (_services: any, _data: any, wire: any) => {
        receivedFunctionId = wire.functionId
        return 'ok'
      },
    })

    const result = await runPikkuFunc(
      'rpc',
      'wire-version-fallback',
      'versionedBase@v2',
      {
        singletonServices: mockSingletonServices,
        data: () => ({}),
        auth: false,
        wire: {},
      }
    )

    assert.equal(result, 'ok')
    assert.equal(receivedFunctionId, 'versionedBase')
  })
})

describe('function-runner helpers', () => {
  test('getFunctionNames and getAllFunctionNames should include addon namespaces', () => {
    addTestFunction('rootFunc', { func: async () => 'ok' })
    pikkuState(null, 'addons', 'packages').set('stripe', {
      package: '@addon/stripe',
    } as any)
    addFunction(
      'addonFunc',
      {
        func: async () => 'ok',
      } as any,
      '@addon/stripe'
    )
    pikkuState('@addon/stripe', 'function', 'meta').addonFunc = {
      pikkuFuncId: 'addonFunc',
      sessionless: true,
      permissions: [],
    } as any

    assert.deepEqual(getFunctionNames().sort(), ['rootFunc'])
    assert.deepEqual(getFunctionNames('@addon/stripe').sort(), ['addonFunc'])
    assert.deepEqual(getAllFunctionNames().sort(), [
      'rootFunc',
      'stripe:addonFunc',
    ])
  })
})

describe('runPikkuFunc - scopes', () => {
  const runWithScopes = (
    funcName: string,
    {
      scopes,
      sessionScopes,
      data = () => ({}),
    }: {
      scopes?: string[]
      sessionScopes?: string[]
      data?: () => any
    }
  ) =>
    runPikkuFunc('rpc', Math.random().toString(), funcName, {
      singletonServices: mockSingletonServices,
      data,
      auth: false,
      wire: { session: { userId: 'u1', scopes: sessionScopes } as any },
    })

  test('runs the function when the session holds the required scope', async () => {
    addTestFunction('scoped', {
      func: async () => 'ok',
      scopes: ['invoices:create'],
    })

    const result = await runWithScopes('scoped', {
      sessionScopes: ['invoices:create'],
    })

    assert.equal(result, 'ok')
  })

  test('throws MissingScopeError when the session lacks the scope', async () => {
    addTestFunction('scoped', {
      func: async () => 'ok',
      scopes: ['invoices:create'],
    })

    await assert.rejects(
      () => runWithScopes('scoped', { sessionScopes: ['billing:read'] }),
      MissingScopeError
    )
  })

  test('honours wildcards held by the session', async () => {
    addTestFunction('scoped', {
      func: async () => 'ok',
      scopes: ['admin:invoices:create'],
    })

    const result = await runWithScopes('scoped', { sessionScopes: ['admin:*'] })

    assert.equal(result, 'ok')
  })

  test('does not gate a function that declares no scopes', async () => {
    addTestFunction('unscoped', { func: async () => 'ok' })

    const result = await runWithScopes('unscoped', { sessionScopes: [] })

    assert.equal(result, 'ok')
  })

  test('reads scopes from function meta when the config omits them', async () => {
    addTestFunction('metaScoped', { func: async () => 'ok' })
    pikkuState(null, 'function', 'meta').metaScoped.scopes = ['invoices:create']

    await assert.rejects(
      () => runWithScopes('metaScoped', { sessionScopes: [] }),
      MissingScopeError
    )
  })

  describe('live scopes', () => {
    const runLive = (
      session: Record<string, unknown>,
      resolve: (userId: string) => Promise<string[]>
    ) =>
      runPikkuFunc('rpc', Math.random().toString(), 'liveFn', {
        singletonServices: {
          ...mockSingletonServices,
          scopeService: { resolveScopes: resolve } as any,
        },
        data: () => ({}),
        auth: false,
        wire: { session: { userId: 'u1', ...session } as any },
      })

    const liveFunction = (live: boolean) => {
      addTestFunction('liveFn', { func: async () => 'ok', scopes: ['admin'] })
      if (live) {
        pikkuState(null, 'function', 'meta').liveFn.liveScopes = true
      }
    }

    test('re-reads a resolved snapshot and refuses a revoked grant', async () => {
      liveFunction(true)
      await assert.rejects(
        () =>
          runLive(
            { scopes: ['admin'], scopesResolvedAt: Date.now() },
            async () => []
          ),
        MissingScopeError
      )
    })

    test('re-reads even when the snapshot is fresh and accepts a new grant', async () => {
      liveFunction(true)
      let reads = 0
      const result = await runLive(
        { scopes: [], scopesResolvedAt: Date.now() },
        async () => {
          reads++
          console.log(new Error().stack?.split('\n').slice(1, 5).join('\n'))
          return ['admin']
        }
      )
      assert.equal(result, 'ok')
      assert.equal(reads, 1)
    })

    test('the body and permissions see the refreshed scopes, not the cached ones', async () => {
      let seenByPermission: string[] | undefined
      addTestFunction('liveFn', {
        func: async (_services: any, _data: any, wire: any) =>
          wire.session.scopes,
        scopes: ['admin'],
        permissions: {
          sees: async (_s: any, _d: any, wire: any) => {
            seenByPermission = wire.session.scopes
            return true
          },
        },
      })
      pikkuState(null, 'function', 'meta').liveFn.liveScopes = true
      const result = await runLive(
        { scopes: ['admin', 'extra'], scopesResolvedAt: Date.now() },
        async () => ['admin']
      )
      assert.deepEqual(result, ['admin'])
      assert.deepEqual(seenByPermission, ['admin'])
    })

    test('a non-live function trusts the session snapshot', async () => {
      liveFunction(false)
      let reads = 0
      const result = await runLive(
        { scopes: ['admin'], scopesResolvedAt: Date.now() },
        async () => {
          reads++
          console.log(new Error().stack?.split('\n').slice(1, 5).join('\n'))
          return []
        }
      )
      assert.equal(result, 'ok')
      assert.equal(reads, 0)
    })

    test('scopes a mapSession set (no stamp) stay authoritative', async () => {
      liveFunction(true)
      let reads = 0
      const result = await runLive({ scopes: ['admin'] }, async () => {
        reads++
        console.log(new Error().stack?.split('\n').slice(1, 5).join('\n'))
        return []
      })
      assert.equal(result, 'ok')
      assert.equal(reads, 0)
    })
  })

  // The load-bearing test. Scopes are an AND gate separate from permissions, so
  // a passing global (or function) permission must never satisfy a scope.
  test('a passing global permission does not satisfy a scope', async () => {
    addGlobalPermission([async () => true])
    addTestFunction('scoped', { func: async () => 'ok', scopes: ['admin'] })

    await assert.rejects(
      () => runWithScopes('scoped', { sessionScopes: [] }),
      MissingScopeError
    )
  })

  test('a passing function permission does not satisfy a scope', async () => {
    addTestFunction('scoped', {
      func: async () => 'ok',
      scopes: ['admin'],
      permissions: { allow: [async () => true] },
    })

    await assert.rejects(
      () => runWithScopes('scoped', { sessionScopes: [] }),
      MissingScopeError
    )
  })

  test('a held scope does not bypass a failing permission', async () => {
    addTestFunction('scoped', {
      func: async () => 'ok',
      scopes: ['admin'],
      permissions: { deny: [async () => false] },
    })

    await assert.rejects(
      () => runWithScopes('scoped', { sessionScopes: ['admin'] }),
      { message: 'Permission denied' }
    )
  })

  test('a failing scope short-circuits before permissions run', async () => {
    let permissionRan = false
    addTestFunction('scoped', {
      func: async () => 'ok',
      scopes: ['admin'],
      permissions: {
        allow: [
          async () => {
            permissionRan = true
            return true
          },
        ],
      },
    })

    await assert.rejects(
      () => runWithScopes('scoped', { sessionScopes: [] }),
      MissingScopeError
    )
    assert.equal(permissionRan, false)
  })

  // Scopes depend only on the session, so a denied request must never pay to
  // parse or validate its body.
  test('a failing scope short-circuits before the data is evaluated', async () => {
    addTestFunction('scoped', { func: async () => 'ok', scopes: ['admin'] })

    await assert.rejects(
      () =>
        runWithScopes('scoped', {
          sessionScopes: [],
          data: () => {
            throw new Error('data should not have been evaluated')
          },
        }),
      MissingScopeError
    )
  })

  test('fails closed when there is no session at all', async () => {
    addTestFunction('scoped', { func: async () => 'ok', scopes: ['admin'] })

    await assert.rejects(
      () =>
        runPikkuFunc('rpc', Math.random().toString(), 'scoped', {
          singletonServices: mockSingletonServices,
          data: () => ({}),
          auth: false,
          wire: {},
        }),
      MissingScopeError
    )
  })

  test('input preparation follows the registered schema and each transport', async () => {
    addTestFunction('planned', {
      func: async (_services: CoreServices, data: unknown) => data,
    })
    pikkuState(null, 'function', 'meta').planned!.inputSchemaName = 'Input'
    const schema = {
      properties: { count: { type: 'integer', default: '2' } },
    }
    const invoke = (coerceDataFromSchema: boolean) =>
      runPikkuFunc('rpc', 'planned', 'planned', {
        singletonServices: mockSingletonServices,
        auth: false,
        data: () => ({}),
        wire: {},
        coerceDataFromSchema,
      })
    addSchema('Input', schema)
    assert.deepEqual(await invoke(true), { count: 2 })
    assert.deepEqual(await invoke(false), { count: '2' })
    schema.properties.count.type = 'array'
    addSchema('Input', schema)
    assert.deepEqual(await invoke(true), { count: ['2'] })
    addSchema('Input', { properties: { page: { default: 3 } } })
    assert.deepEqual(await invoke(true), { page: 3 })
  })

  describe('schema defaults', () => {
    const addPagedFunction = (funcName: string, seen: { data?: any }) => {
      addSchema('PagedInput', {
        properties: {
          page: { type: 'number', default: 1 },
          limit: { type: 'number', default: 50 },
        },
      })
      addTestFunction(funcName, {
        func: async (_services: any, data: any) => {
          seen.data = data
          return 'ok'
        },
      })
      pikkuState(null, 'function', 'meta')[funcName]!.inputSchemaName =
        'PagedInput'
    }

    // The whole point of the fix: `{}` validates because a defaulted property
    // is not `required`, so without this the body reads `undefined` for a value
    // its generated type declares as a number.
    test('a function called with {} receives its schema defaults', async () => {
      const seen: { data?: any } = {}
      addPagedFunction('paged', seen)

      await runPikkuFunc('rpc', Math.random().toString(), 'paged', {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({}),
        auth: false,
        wire: {},
      })

      assert.equal(seen.data.page, 1)
      assert.equal(seen.data.limit, 50)
    })

    // `coerceDataFromSchema` is not passed here, exactly as a direct RPC
    // invocation leaves it. Defaults belong to the schema rather than to the
    // transport, so they must not ride on that flag — and a call made with no
    // arguments at all still has to get them.
    test('defaults apply with coercion off and no data', async () => {
      const seen: { data?: any } = {}
      addPagedFunction('pagedNoCoerce', seen)

      await runPikkuFunc('rpc', Math.random().toString(), 'pagedNoCoerce', {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => undefined,
        auth: false,
        wire: {},
      })

      assert.equal(seen.data.page, 1)
      assert.equal(seen.data.limit, 50)
    })

    test('a supplied value survives', async () => {
      const seen: { data?: any } = {}
      addPagedFunction('pagedSupplied', seen)

      await runPikkuFunc('rpc', Math.random().toString(), 'pagedSupplied', {
        singletonServices: mockSingletonServices,
        getAllServices: () => mockServices,
        data: () => ({ page: 3 }),
        auth: false,
        wire: {},
      })

      assert.equal(seen.data.page, 3)
      assert.equal(seen.data.limit, 50)
    })
  })
})

describe('runPikkuFunc - secrets', () => {
  const singletonServicesWithSecrets = {
    ...mockSingletonServices,
    secrets: { getSecret: async () => 'super-secret' },
  } as any

  const addSecretReadingFunction = (
    funcName: string,
    seen: { error?: unknown }
  ) => {
    addTestFunction(funcName, {
      func: async (services: any) => {
        try {
          return services.secrets
        } catch (error) {
          seen.error = error
          return 'denied'
        }
      },
    })
  }

  const run = (funcName: string) =>
    runPikkuFunc('rpc', Math.random().toString(), funcName, {
      singletonServices: singletonServicesWithSecrets,
      getAllServices: () => singletonServicesWithSecrets,
      data: () => ({}),
      auth: false,
      wire: {},
    })

  test('the secretless view keeps analytics lazy and scoped to one call', async () => {
    addTestFunction('usesAnalytics', {
      func: async (services: CoreServices) => {
        const descriptor = Object.getOwnPropertyDescriptor(
          services,
          'analytics'
        )
        assert.equal(typeof descriptor?.get, 'function')
        assert.throws(() => services.secrets, SecretAccessDeniedError)
        const analytics = services.analytics
        assert.ok(analytics)
        assert.equal(services.analytics, analytics)
        return analytics
      },
    })
    assert.notEqual(await run('usesAnalytics'), await run('usesAnalytics'))
  })

  test('protects the merged services without decorating either source', async () => {
    const singletonServices = Object.freeze({
      ...singletonServicesWithSecrets,
      label: 'singleton',
    })
    const wireServices = Object.freeze({
      secrets: { token: 'wire' },
      label: 'wire',
    })
    addTestFunction('isolatedServices', {
      func: async (services: CoreServices & { label: string }) => {
        assert.equal(services.label, 'wire')
        assert.throws(() => services.secrets, SecretAccessDeniedError)
        assert.ok(!Object.keys(services).includes('secrets'))
        services.label = 'changed'
        return services
      },
    })
    const invoke = () =>
      runPikkuFunc('rpc', 'isolatedServices', 'isolatedServices', {
        singletonServices,
        wireServices,
        wire: {},
        data: () => ({}),
      })
    const [left, right] = await Promise.all([invoke(), invoke()])
    assert.notStrictEqual(left, right)
    assert.equal(wireServices.secrets.token, 'wire')
    assert.equal(await singletonServices.secrets.getSecret(), 'super-secret')
    assert.ok(!('analytics' in singletonServices))
    assert.ok(!('analytics' in wireServices))
  })

  test('stripping secrets keeps analytics lazy and scoped to one invocation', async () => {
    let initializations = 0
    const singletonServices = { ...singletonServicesWithSecrets }
    Object.defineProperty(singletonServices, 'analyticsSinks', {
      get() {
        initializations++
        return undefined
      },
    })
    addTestFunction('maybeRecord', {
      func: async (services: CoreServices, { record }: { record: boolean }) => {
        if (!record) return
        const analytics = services.analytics
        assert.ok(analytics)
        assert.strictEqual(services.analytics, analytics)
        return analytics
      },
    })
    const invoke = (record: boolean) =>
      runPikkuFunc('rpc', Math.random().toString(), 'maybeRecord', {
        singletonServices,
        data: () => ({ record }),
        auth: false,
        wire: {},
      })

    await invoke(false)
    assert.equal(initializations, 0)
    const first = await invoke(true)
    const second = await invoke(true)
    assert.equal(initializations, 2)
    assert.notStrictEqual(first, second)
  })

  test('a function never receives the secrets service', async () => {
    const seen: { error?: unknown } = {}
    addSecretReadingFunction('readsSecrets', seen)

    assert.equal(await run('readsSecrets'), 'denied')
    assert.ok(seen.error instanceof SecretAccessDeniedError)
  })

  test('no metadata flag can restore the secrets service', async () => {
    const seen: { error?: unknown } = {}
    addSecretReadingFunction('claimsAnExemption', seen)
    Object.assign(pikkuState(null, 'function', 'meta')['claimsAnExemption']!, {
      secretBroker: true,
    })

    assert.equal(await run('claimsAnExemption'), 'denied')
    assert.ok(seen.error instanceof SecretAccessDeniedError)
  })
})

describe('runPikkuFunc - hot-path services', () => {
  test('permissions get one cached secretless view of the singleton services across invocations', async () => {
    const singletons = {
      ...mockSingletonServices,
      secrets: { getSecret: async () => 'super-secret' },
    } as any
    const seen: any[] = []
    let secretsError: unknown
    addTestFunction('permHotPath', {
      func: async () => 'ok',
      permissions: {
        allow: [
          async (services: any) => {
            seen.push(services)
            try {
              services.secrets
            } catch (error) {
              secretsError = error
            }
            return true
          },
        ],
      },
    })
    const run = () =>
      runPikkuFunc('rpc', Math.random().toString(), 'permHotPath', {
        singletonServices: singletons,
        getAllServices: () => singletons,
        data: () => ({}),
        auth: false,
        wire: {},
      })
    await run()
    await run()
    assert.equal(seen.length, 2)
    assert.notEqual(seen[0], singletons)
    assert.equal(seen[0], seen[1], 'the view is built once, not per call')
    assert.ok(secretsError instanceof SecretAccessDeniedError)
  })

  test('the credential wire service is only built when credentials are used', async () => {
    // Building the service resolves the declared credentials, which lists their keys.
    let resolved = 0
    pikkuState(
      null,
      'package',
      'credentialsMeta',
      new Proxy(
        {},
        {
          ownKeys() {
            resolved++
            return []
          },
        }
      ) as any
    )
    const singletons = {
      ...mockSingletonServices,
      credentialService: {
        getAll: async () => ({}),
        get: async () => undefined,
      },
    } as any
    let wireSeen: any
    addTestFunction('lazyCreds', {
      func: async (_s: any, _d: any, wire: any) => {
        wireSeen = wire
        return 'ok'
      },
    })
    await runPikkuFunc('rpc', Math.random().toString(), 'lazyCreds', {
      singletonServices: singletons,
      getAllServices: () => singletons,
      data: () => ({}),
      auth: false,
      wire: {},
    })
    assert.equal(typeof wireSeen.getCredentials, 'function')
    assert.equal(resolved, 0, 'not built when the function never asks')
    await wireSeen.getCredentials().catch(() => undefined)
    assert.ok(resolved > 0, 'built on first use')
  })
})

describe('runPikkuFunc - inline compensate', () => {
  const run = (name: string, data: any, wire: any = {}) =>
    runPikkuFunc('rpc', Math.random().toString(), name, {
      singletonServices: mockSingletonServices,
      getAllServices: () => mockServices,
      data: () => data,
      auth: false,
      wire,
    })

  test('runs the declared compensate as <id>:compensate with the forward input', async () => {
    const seen: any[] = []
    addTestFunction('charge', {
      func: async () => ({ chargeId: 'c1' }),
      compensate: async (_s: any, data: any, wire: any) => {
        seen.push({ data, compensatingFor: wire.workflow?.compensatingFor })
        return { refunded: true }
      },
    })
    const compensatingFor = { ok: true, output: { chargeId: 'c1' } }
    const result = await run(
      'charge:compensate',
      { amount: 5 },
      { workflow: { compensatingFor } }
    )
    assert.deepEqual(result, { refunded: true })
    assert.deepEqual(seen, [{ data: { amount: 5 }, compensatingFor }])
  })

  test('a compensation does not judge the forward input by its refinements again', async () => {
    const reserved = new Set<string>()
    const input = z
      .object({ id: z.string() })
      .refine((v) => !reserved.has(v.id))
    const seen: string[] = []
    addTestFunction('reserve', {
      input,
      func: async (_s: any, data: any) => {
        reserved.add(data.id)
        return {}
      },
      compensate: async (_s: any, data: any) => {
        seen.push(data.id)
        return { released: true }
      },
    })
    await run('reserve', { id: 'a' })
    await assert.rejects(run('reserve', { id: 'a' }))
    assert.deepEqual(await run('reserve:compensate', { id: 'a' }), {
      released: true,
    })
    assert.deepEqual(seen, ['a'])
  })

  test('the forward function still runs as itself', async () => {
    addTestFunction('charge', {
      func: async () => 'forward',
      compensate: async () => 'undo',
    })
    assert.equal(await run('charge', {}), 'forward')
  })

  test('a function without compensate has no :compensate sibling', async () => {
    addTestFunction('plain', { func: async () => 'x' })
    await assert.rejects(run('plain:compensate', {}), /Function not found/)
  })
})

describe('disabled functions', () => {
  test('a disabled function cannot be registered', () => {
    assert.throws(
      () =>
        addFunction('retired', {
          disabled: 'no callers',
          func: async () => 'never',
        }),
      /Function 'retired' is disabled \(no callers\) and cannot be registered\./
    )
    assert.ok(!pikkuState(null, 'function', 'functions').has('retired'))
  })
})
