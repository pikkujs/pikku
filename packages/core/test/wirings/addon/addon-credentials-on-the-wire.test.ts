import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addFunction,
  runPikkuFunc,
} from '../../../src/function/function-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'
import {
  addGlobalMiddleware,
  addTagMiddleware,
} from '../../../src/middleware-runner.js'
import { appWireOf } from '../../../src/wirings/addon/addon-reach.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'

const A = '@addon/a'
const B = '@addon/b'
const logger = { info() {}, warn() {}, error() {}, debug() {} }
const USER = { app_key: 'APP', a_cred: 'A', b_cred: 'B', lent: 'LENT' }
const DEPLOYMENT: Record<string, string> = { b_shared: 'SHARED' }

describe('the credentials an addon finds on the wire', () => {
  let app: CoreSingletonServices
  let stored: Record<string, unknown>

  const define = (
    packageName: string | null,
    name: string,
    func: (services: unknown, data: any, wire: any) => unknown
  ) => {
    pikkuState(packageName, 'function', 'meta')[name] = {
      pikkuFuncId: name,
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    } as never
    pikkuState(packageName, 'rpc', 'meta')[name] = name as never
    addFunction(name, { auth: false, func } as never, packageName)
  }
  const run = (packageName: string | null, name: string, data = {}) =>
    runPikkuFunc('rpc', name, name, {
      singletonServices: app,
      data: () => data,
      wire: { pikkuUserId: 'user-1' },
      auth: false,
      packageName,
    } as never) as Promise<any>

  /** A credential the addon did not declare is refused, as its `credentialService` and the broker do. */
  const ask = async (wire: any, name: string) => {
    try {
      return await wire.getCredential(name)
    } catch (error: any) {
      return error.message.startsWith('Access denied') ? 'REFUSED' : error
    }
  }
  const read = async (_services: unknown, _data: unknown, wire: any) => {
    const one: Record<string, unknown> = {}
    for (const name of [...Object.keys(USER), 'b_shared'])
      one[name] = await ask(wire, name)
    return { one, all: await wire.getCredentials() }
  }
  const call = (_services: unknown, { to }: { to: string }, wire: any) =>
    wire.rpc.invoke(to, {})

  beforeEach(() => {
    resetPikkuState()
    stored = { ...USER }
    app = {
      config: {},
      logger,
      credentialService: {
        getAll: async (userId: string) =>
          userId === 'user-1' ? { ...stored } : { b_cred: 'OWNER' },
        get: async (name: string) => DEPLOYMENT[name] ?? null,
      },
    } as never
    pikkuState(null, 'package', 'singletonServices', app)
    wireAddon({ name: 'a', package: A, uses: { b: 'b' } })
    wireAddon({ name: 'b', package: B })
    for (const name of [A, B])
      pikkuState(name, 'package', 'factories', {
        createSingletonServices: async () => ({ logger }),
      } as never)
    pikkuState(A, 'package', 'credentialsMeta', {
      a_cred: { name: 'a_cred', type: 'wire' },
    } as never)
    pikkuState(B, 'package', 'credentialsMeta', {
      b_cred: { name: 'b_cred', type: 'wire' },
      b_shared: { name: 'b_shared', type: 'singleton' },
    } as never)
    define(null, 'call', call)
    define(A, 'call', call)
    define(B, 'read', read)
    define(B, 'readViaSibling', (_s, _d, wire) => wire.rpc.invoke('read', {}))
  })

  const own = { b_cred: 'B', b_shared: 'SHARED' }
  const seen = {
    one: { app_key: 'REFUSED', a_cred: 'REFUSED', lent: 'REFUSED', ...own },
    all: own,
  }

  test('are its own when it is called directly', async () => {
    assert.deepEqual(await run(B, 'read'), seen)
  })

  test("are its own when the app's code calls it", async () => {
    assert.deepEqual(await run(null, 'call', { to: 'b:read' }), seen)
  })

  test('are its own when another addon calls it', async () => {
    assert.deepEqual(await run(A, 'call', { to: 'b:read' }), seen)
  })

  test('stay its own when it calls itself', async () => {
    assert.deepEqual(await run(null, 'call', { to: 'b:readViaSibling' }), seen)
  })

  test('leave the caller with what it could read before', async () => {
    define(null, 'around', async (_s, _d, wire) => {
      const before = await wire.getCredential('app_key')
      await wire.rpc.invoke('b:read', {})
      return [before, await wire.getCredential('app_key')]
    })
    assert.deepEqual(await run(null, 'around'), ['APP', 'APP'])
  })

  test('do not keep the framework from using what the app configured', async () => {
    define(null, 'appRead', async (_s, _d, wire) =>
      wire.getCredential('app_key')
    )
    define(B, 'back', async (_s, _d, wire) => [
      await ask(wire, 'app_key'),
      await appWireOf(wire).getCredential!('app_key'),
    ])
    assert.deepEqual(await run(null, 'call', { to: 'b:back' }), [
      'REFUSED',
      'APP',
    ])
    assert.equal(await run(null, 'call', { to: 'appRead' }), 'APP')
  })

  test('include what the app grants it', async () => {
    wireAddon({ name: 'b', package: B, credentialGrants: ['lent'] })
    const { one, all } = await run(A, 'call', { to: 'b:read' })
    assert.equal(one.lent, 'LENT')
    assert.equal(one.app_key, 'REFUSED')
    assert.deepEqual(all, { ...own, lent: 'LENT' })
  })

  test('are those the app lent or renamed on a route that names only the package', async () => {
    wireAddon({
      name: 'b',
      package: B,
      credentialGrants: ['lent'],
      credentialOverrides: { b_cred: 'app_key' },
    })
    const { one } = await run(B, 'read')
    assert.equal(one.lent, 'LENT')
    assert.equal(one.b_cred, 'APP')
  })

  test('can be renamed while the addon may read them all', async () => {
    pikkuState(null, 'package', 'credentialsMeta', {
      held: { name: 'held', type: 'wire' },
    } as never)
    DEPLOYMENT.held = 'DEPLOYED'
    wireAddon({
      name: 'b',
      package: B,
      globalCredentials: 'an admin tool',
      credentialOverrides: { b_cred: { name: 'held', mode: 'singleton' } },
    })
    const { one } = await run(null, 'call', { to: 'b:read' })
    assert.equal(one.b_cred, 'DEPLOYED')
    assert.equal(one.app_key, 'APP')
    delete DEPLOYMENT.held
  })

  test('leave no trace of the app on a copy of the wire', async () => {
    let copied: unknown
    define(B, 'copy', async (_services: unknown, _data: unknown, wire: any) => {
      const copy = { ...wire }
      copied = appWireOf(copy) === copy && appWireOf(wire) !== wire
    })
    await run(B, 'copy')
    assert.equal(copied, true)
  })

  test('are read under the name the app gave them', async () => {
    wireAddon({
      name: 'b',
      package: B,
      credentialOverrides: { b_cred: 'app_key' },
    })
    const { one, all } = await run(A, 'call', { to: 'b:read' })
    assert.equal(one.b_cred, 'APP')
    assert.equal(one.app_key, 'REFUSED')
    assert.deepEqual(all, { b_cred: 'APP', b_shared: 'SHARED' })
  })

  test('are everything when the app opts it out of scoping', async () => {
    wireAddon({ name: 'b', package: B, globalCredentials: 'an admin tool' })
    const { one } = await run(null, 'call', { to: 'b:read' })
    assert.equal(one.app_key, 'APP')
    assert.equal(one.a_cred, 'A')
  })

  test('are limited when the host made the accessors itself', async () => {
    const host = {
      getCredential: async (name: string) => (USER as any)[name] ?? null,
      getCredentials: async () => ({ ...USER }),
    }
    const result = (await runPikkuFunc('rpc', 'read', 'read', {
      singletonServices: app,
      data: () => ({}),
      wire: host,
      auth: false,
      packageName: B,
    } as never)) as any
    assert.deepEqual(result.all, { b_cred: 'B' })
    assert.equal(result.one.app_key, 'REFUSED')
  })

  test('can be set, when it declares them', async () => {
    define(B, 'set', async (_s, _d, wire) => {
      assert.throws(() => wire.setCredential('app_key', 'X'), /Access denied/)
      wire.setCredential('b_cred', 'NEW')
      return wire.getCredential('b_cred')
    })
    define(null, 'around', async (_s, _d, wire) => [
      await wire.rpc.invoke('b:set', {}),
      await wire.getCredential('app_key'),
    ])
    assert.deepEqual(await run(null, 'around'), ['NEW', 'APP'])
  })

  test('set by the app during the call reach the addon that declares them', async () => {
    define(null, 'around', async (_s, _d, wire) => {
      wire.setCredential('b_cred', 'FRESH')
      wire.setCredential('app_key', 'NEW')
      return wire.rpc.invoke('b:read', {})
    })
    const { one } = await run(null, 'around')
    assert.equal(one.b_cred, 'FRESH')
    assert.equal(one.app_key, 'REFUSED')
  })

  test('are read as the app declares them when it lends them', async () => {
    pikkuState(null, 'package', 'credentialsMeta', {
      lent: { name: 'lent', type: 'singleton' },
    } as never)
    DEPLOYMENT.lent = 'DEPLOYED'
    for (const lend of [
      { credentialGrants: ['lent'] },
      { globalCredentials: 'an admin tool' },
    ]) {
      wireAddon({ name: 'b', package: B, ...lend })
      const { one } = await run(null, 'call', { to: 'b:read' })
      assert.equal(one.lent, 'DEPLOYED')
    }
    delete DEPLOYMENT.lent
  })

  test('are read afresh when the app calls it again', async () => {
    for (const credentialOverrides of [undefined, { b_cred: 'token' }]) {
      const name = credentialOverrides ? 'token' : 'b_cred'
      wireAddon({ name: 'b', package: B, credentialOverrides })
      stored[name] = 'T1'
      define(null, 'around', async (_s, _d, wire) => {
        const first = await wire.rpc.invoke('b:read', {})
        stored[name] = 'T2'
        return [first, await wire.rpc.invoke('b:readViaSibling', {})].map(
          ({ one }) => one.b_cred
        )
      })
      assert.deepEqual(await run(null, 'around'), ['T1', 'T2'])
    }
  })

  test("do not limit the app's own middleware and wire services", async () => {
    const found: unknown[] = []
    addGlobalMiddleware([
      async (_services: unknown, wire: any, next: any) => {
        found.push(await wire.getCredential('app_key'))
        wire.setCredential('by_middleware', 'M')
        await next()
      },
    ] as never)
    pikkuState(null, 'package', 'factories', {
      createWireServices: async (_services: unknown, wire: any) => {
        found.push(await wire.getCredential('app_key'))
        return {}
      },
    } as never)
    define(B, 'look', async (_s, _d, wire) => [
      await ask(wire, 'app_key'),
      await ask(wire, 'by_middleware'),
      await wire.getCredentials(),
      await appWireOf(wire).getCredential!('by_middleware'),
    ])
    assert.deepEqual(await run(B, 'look'), ['REFUSED', 'REFUSED', own, 'M'])
    assert.deepEqual(found, ['APP', 'APP'])
  })

  test('are found by every addon when the host made the accessors', async () => {
    define(A, 'around', async (_s, _d, wire) => [
      await wire.getCredential('a_cred'),
      await ask(wire, 'b_cred'),
      (await wire.rpc.invoke('b:read', {})).all,
      await appWireOf(wire).getCredential!('app_key'),
    ])
    const result = await runPikkuFunc('rpc', 'around', 'around', {
      singletonServices: app,
      data: () => ({}),
      wire: {
        getCredential: async (name: string) => (USER as any)[name] ?? null,
        getCredentials: async () => ({ ...USER }),
      },
      auth: false,
      packageName: A,
    } as never)
    assert.deepEqual(result, ['A', 'REFUSED', { b_cred: 'B' }, 'APP'])
  })

  test('are those of the user a call is made for', async () => {
    define(null, 'appRead', (_s, _d, wire) => wire.getCredential('b_cred'))
    define(null, 'around', async (_s, _d, wire) => {
      wire.setCredential('b_cred', "THE STARTER'S")
      const owner = { pikkuUserId: 'user-2' }
      return [
        await wire.rpc.rpcWithWire('appRead', {}, owner),
        (await wire.rpc.rpcWithWire('b:read', {}, owner)).one.b_cred,
        await wire.getCredential('b_cred'),
      ]
    })
    assert.deepEqual(await run(null, 'around'), [
      'OWNER',
      'OWNER',
      "THE STARTER'S",
    ])
  })

  test('stay limited when app middleware wraps the accessor', async () => {
    addGlobalMiddleware([
      async (_services: unknown, wire: any, next: any) => {
        const before = wire.getCredential
        wire.getCredential = async (name: string) =>
          name === 'b_cred' ? 'VAULT' : before(name)
        await next()
      },
    ] as never)
    for (const result of [
      await run(B, 'read'),
      await run(null, 'call', { to: 'b:read' }),
    ]) {
      assert.equal(result.one.b_cred, 'VAULT')
      assert.equal(result.one.app_key, 'REFUSED')
    }
  })

  test("come from the app's own accessor when a function replaces it", async () => {
    define(null, 'around', async (_s, _d, wire) => {
      wire.getCredential = async (name: string) => `vault ${name}`
      return wire.rpc.invoke('b:read', {})
    })
    const { one } = await run(null, 'around')
    assert.equal(one.b_cred, 'vault b_cred')
    assert.equal(one.app_key, 'REFUSED')
  })

  test('are found when the accessors of a host call each other', async () => {
    const host = {
      async getCredential(name: string) {
        return ((await this.getCredentials()) as any)[name] ?? null
      },
      getCredentials: async () => ({ ...USER }),
    }
    for (const wire of [host]) {
      const result = (await runPikkuFunc('rpc', 'read', 'read', {
        singletonServices: app,
        data: () => ({}),
        wire: { ...wire },
        auth: false,
        packageName: B,
      } as never)) as any
      assert.equal(result.one.b_cred, 'B')
      assert.equal(result.one.app_key, 'REFUSED')
    }
  })

  test('do not limit middleware the app put on the addon or on a route to it', async () => {
    const found: unknown[] = []
    const middleware = async (_services: unknown, wire: any, next: any) => {
      found.push(await wire.getCredential('app_key'))
      wire.setCredential('by_middleware', 'M')
      await next()
    }
    define(B, 'look', (_s, _d, wire) => ask(wire, 'by_middleware'))
    addTagMiddleware('tagged', [middleware] as never)
    wireAddon({ name: 'b', package: B, tags: ['tagged'] })
    assert.equal(await run(null, 'call', { to: 'b:look' }), 'REFUSED')

    wireAddon({ name: 'b', package: B })
    const routed = await runPikkuFunc('rpc', 'route', 'b:look', {
      singletonServices: app,
      data: () => ({}),
      wire: { pikkuUserId: 'user-1' },
      wireMiddleware: [middleware],
      auth: false,
      packageName: null,
    } as never)
    assert.equal(routed, 'REFUSED')
    // A contract route of the addon, in a group of the app.
    await runPikkuFunc('rpc', 'route', 'look', {
      singletonServices: app,
      data: () => ({}),
      wire: { pikkuUserId: 'user-1' },
      wireMiddleware: [middleware],
      auth: false,
      packageName: B,
    } as never)
    assert.deepEqual(found, ['APP', 'APP', 'APP'])
  })

  test("are the deployment's when lent as such, whatever the addon says", async () => {
    pikkuState(null, 'package', 'credentialsMeta', {
      b_cred: { name: 'b_cred', type: 'singleton' },
    } as never)
    DEPLOYMENT.b_cred = 'DEPLOYED'
    for (const wiring of [
      { credentialGrants: ['b_cred'] },
      { credentialGrants: ['lent'], credentialOverrides: { lent: 'b_cred' } },
    ]) {
      const name = wiring.credentialGrants[0]!
      pikkuState(B, 'package', 'credentialsMeta', {
        [name]: { name, type: 'wire' },
      } as never)
      wireAddon({ name: 'b', package: B, ...wiring })
      const { one } = await run(null, 'call', { to: 'b:read' })
      assert.equal(one[name], 'DEPLOYED')
    }
    delete DEPLOYMENT.b_cred
  })

  test('set for one user are not found by the next', async () => {
    define(null, 'step', async (_s, _d, wire) => {
      if (wire.pikkuUserId === 'user-1') wire.setCredential?.('b_cred', 'SET')
      return wire.getCredential('b_cred')
    })
    define(null, 'around', async (_s, _d, wire) => [
      await wire.rpc.rpcWithWire('step', {}, { pikkuUserId: 'user-1' }),
      await wire.rpc.rpcWithWire('step', {}, { pikkuUserId: 'user-2' }),
    ])
    for (const wire of [
      {},
      {
        pikkuUserId: 'user-1',
        getCredential: async () => 'HOST',
        getCredentials: async () => ({}),
      },
    ]) {
      const [, second] = (await runPikkuFunc('rpc', 'around', 'around', {
        singletonServices: app,
        data: () => ({}),
        wire,
        auth: false,
        packageName: null,
      } as never)) as unknown[]
      assert.equal(second, 'OWNER')
    }
  })

  test('are not read from what the app wrapped for another user', async () => {
    define(null, 'step', (_s, _d, wire) => wire.getCredential('b_cred'))
    define(null, 'around', async (_s, _d, wire) => {
      const before = wire.getCredential
      wire.getCredential = async (name: string) => before(name)
      const owner = { pikkuUserId: 'user-2' }
      return [
        await wire.rpc.rpcWithWire('step', {}, owner),
        (await wire.rpc.rpcWithWire('b:read', {}, owner)).one.b_cred,
      ]
    })
    assert.deepEqual(await run(null, 'around'), ['OWNER', 'OWNER'])
  })
})
