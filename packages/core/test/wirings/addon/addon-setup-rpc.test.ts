import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addFunction,
  runPikkuFunc,
} from '../../../src/function/function-runner.js'
import { addGlobalMiddleware } from '../../../src/middleware-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'
import { runMCPTool } from '../../../src/wirings/mcp/mcp-runner.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'

const A = '@addon/a'
const B = '@addon/b'
const logger = { info() {}, warn() {}, error() {}, debug() {} }

describe('the rpc an addon finds on the wire before its function runs', () => {
  let app: CoreSingletonServices
  let answers: Record<string, unknown>

  const define = (
    packageName: string | null,
    name: string,
    func: (services: unknown, data: any, wire: any) => unknown,
    config: object = {}
  ) => {
    pikkuState(packageName, 'function', 'meta')[name] = {
      pikkuFuncId: name,
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    } as never
    pikkuState(packageName, 'rpc', 'meta')[name] = name as never
    addFunction(name, { auth: false, func, ...config } as never, packageName)
  }
  const run = (packageName: string | null, name: string) =>
    runPikkuFunc('rpc', name, name, {
      singletonServices: app,
      data: () => ({}),
      wire: {},
      auth: false,
      packageName,
    } as never)
  const attempt = async (wire: any, name: string) => {
    try {
      return await wire.rpc.invoke(name, {})
    } catch (error: any) {
      return error.constructor.name
    }
  }
  /** What the code of an addon gets when it calls the app, an addon it may not use, and itself. */
  const reach = async (where: string, wire: any) => {
    answers[where] = [
      await attempt(wire, 'secret'),
      await attempt(wire, 'a:secret'),
      await attempt(wire, 'own'),
    ]
  }
  const limited = ['RPCNotFoundError', 'AddonNotUsedError', 'OWN']

  beforeEach(() => {
    resetPikkuState()
    answers = {}
    app = { config: {}, logger } as never
    pikkuState(null, 'package', 'singletonServices', app)
    wireAddon({ name: 'a', package: A, uses: { b: 'b' } })
    wireAddon({ name: 'b', package: B })
    pikkuState(A, 'package', 'factories', {
      createSingletonServices: async () => ({ logger }),
    } as never)
    let busy = false
    const once = async (where: string, wire: any) => {
      if (busy) return
      busy = true
      await reach(where, wire)
      busy = false
    }
    pikkuState(B, 'package', 'factories', {
      createSingletonServices: async () => ({ logger }),
      createWireServices: async (_services: unknown, wire: any) => {
        await once('wire services', wire)
        return {}
      },
    } as never)
    define(null, 'secret', () => 'SECRET')
    define(A, 'secret', () => 'SECRET OF A')
    define(B, 'own', () => 'OWN')
    define(B, 'work', (_s, _d, wire) => once('body', wire), {
      middleware: [
        async (_services: unknown, wire: any, next: any) => {
          await once('middleware', wire)
          await next()
        },
      ],
      permissions: {
        mine: async (_services: unknown, _data: unknown, wire: any) => {
          await once('permission', wire)
          return true
        },
      },
    })
    for (const caller of [null, A])
      define(caller, 'call', (_s, _d, wire) => wire.rpc.invoke('b:work', {}))
  })

  for (const [who, caller, name] of [
    ['the app calls it', null, 'call'],
    ['another addon calls it', A, 'call'],
    ['it is called directly', B, 'work'],
  ] as const) {
    test(`calls as the addon when ${who}`, async () => {
      await run(caller, name)
      assert.deepEqual(answers, {
        middleware: limited,
        permission: limited,
        'wire services': limited,
        body: limited,
      })
    })
  }

  test("stays the caller's for the app's own middleware and wire services", async () => {
    const found: unknown[] = []
    addGlobalMiddleware([
      async (_services: unknown, wire: any, next: any) => {
        if (wire.functionId === 'plain') {
          found.push(await { ...wire }.rpc.invoke('secret', {}))
          found.push(await wire.rpc.invoke('secret', {}))
        }
        await next()
      },
    ] as never)
    pikkuState(null, 'package', 'factories', {
      createWireServices: async (_services: unknown, wire: any) => {
        if (wire.functionId === 'plain')
          found.push(await wire.rpc.invoke('secret', {}))
        return {}
      },
    } as never)
    define(null, 'appOnly', () => 'APP ONLY')
    define(A, 'plain', (_s, _d, wire) => attempt(wire, 'appOnly'))
    define(null, 'around', async (_s, _d, wire) => [
      await wire.rpc.invoke('a:plain', {}),
      await wire.rpc.invoke('secret', {}),
    ])
    assert.deepEqual(await run(null, 'around'), ['RPCNotFoundError', 'SECRET'])
    assert.deepEqual(found, ['SECRET', 'SECRET', 'SECRET'])
  })

  test('can be replaced, and is not there for the app when none came', async () => {
    const found: unknown[] = []
    addGlobalMiddleware([
      async (_services: unknown, wire: any, next: any) => {
        found.push(wire.rpc)
        wire.rpc = 'MINE'
        found.push(wire.rpc)
        await next()
      },
    ] as never)
    define(B, 'plain', (_s, _d, wire) => attempt(wire, 'own'), {
      middleware: [
        async (_services: unknown, wire: any, next: any) => {
          wire.rpc = 'REPLACED'
          found.push(wire.rpc)
          await next()
        },
      ],
    })
    assert.equal(await run(B, 'plain'), 'OWN')
    assert.deepEqual(found.slice(0, 3), [undefined, 'MINE', 'REPLACED'])
  })

  test('reaches what the app wired for the instance an MCP tool names', async () => {
    wireAddon({ name: 'second', package: B, uses: { a: 'a' } })
    define(B, 'both', async (_s, _d, wire) => [
      await attempt(wire, 'a:secret'),
      await attempt(wire, 'second:own'),
    ])
    pikkuState(null, 'mcp', 'toolsMeta').tool = {
      name: 'tool',
      pikkuFuncId: 'second:both',
    } as never
    const answer = await runMCPTool(
      { id: 1, jsonrpc: '2.0', params: {} } as never,
      { singletonServices: app } as never,
      'tool'
    )
    assert.deepEqual(JSON.parse((answer as any).result[0].text), [
      'SECRET OF A',
      'OWN',
    ])
  })
})
