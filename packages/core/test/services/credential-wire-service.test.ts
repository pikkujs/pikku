import { describe, test } from 'node:test'
import assert from 'node:assert'
import {
  PikkuCredentialWireService,
  createMiddlewareCredentialWireProps,
  createLazyCredentialWireProps,
  createWireServicesCredentialWireProps,
} from '../../src/services/credential-wire-service.js'
import type { CredentialService } from '../../src/services/credential-service.js'
import type { PikkuWire } from '../../src/types/core.types.js'

const mockCredentialService = (
  creds: Record<string, unknown>
): CredentialService => ({
  get: async (name: string) => creds[name] ?? null,
  set: async () => {},
  delete: async () => {},
  has: async (name: string) => name in creds,
  getAll: async () => creds,
})

describe('PikkuCredentialWireService', () => {
  test('should set and get credentials manually', async () => {
    const service = new PikkuCredentialWireService()
    service.set('stripe', { apiKey: 'sk_test' })
    const result = await service.getAll()
    assert.deepStrictEqual(result, { stripe: { apiKey: 'sk_test' } })
  })

  test('should return sync after first load (no credential service)', async () => {
    const service = new PikkuCredentialWireService()
    service.set('foo', 'bar')
    await service.getAll()
    const result = service.getAll()
    assert.ok(!(result instanceof Promise), 'expected sync return')
    assert.deepStrictEqual(result, { foo: 'bar' })
  })

  test('should lazy-load from credential service on first getAll', async () => {
    const credService = mockCredentialService({
      stripe: { apiKey: 'sk_live' },
      github: { token: 'ghp_abc' },
    })
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)

    const result = await service.getAll()
    assert.deepStrictEqual(result, {
      stripe: { apiKey: 'sk_live' },
      github: { token: 'ghp_abc' },
    })
  })

  test('should set pikkuUserId on wire after lazy load', async () => {
    const credService = mockCredentialService({})
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)

    await service.getAll()
    assert.strictEqual(wire.pikkuUserId, 'user-1')
  })

  test('should not overwrite manually set credentials during lazy load', async () => {
    const credService = mockCredentialService({
      stripe: { apiKey: 'from-db' },
    })
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)

    service.set('stripe', { apiKey: 'from-middleware' })
    const result = await service.getAll()
    assert.deepStrictEqual(result.stripe, { apiKey: 'from-middleware' })
  })

  test('should return sync on subsequent calls after lazy load', async () => {
    const credService = mockCredentialService({ stripe: { key: '123' } })
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)

    await service.getAll()
    const result = service.getAll()
    assert.ok(!(result instanceof Promise), 'expected sync return')
    assert.deepStrictEqual(result, { stripe: { key: '123' } })
  })

  test('should not load when no userId resolvable', async () => {
    let called = false
    const credService: CredentialService = {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
      has: async () => false,
      getAll: async () => {
        called = true
        return {}
      },
    }
    const wire: PikkuWire = {}
    const service = new PikkuCredentialWireService(credService, wire)

    const result = await service.getAll()
    assert.deepStrictEqual(result, {})
    assert.strictEqual(called, false)
  })

  test('should deduplicate concurrent lazy load calls', async () => {
    let callCount = 0
    const credService: CredentialService = {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
      has: async () => false,
      getAll: async () => {
        callCount++
        return { stripe: { key: 'test' } }
      },
    }
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)

    const [r1, r2] = await Promise.all([service.getAll(), service.getAll()])
    assert.strictEqual(callCount, 1)
    assert.deepStrictEqual(r1, r2)
  })

  /**
   * The regression the `loaded` flag was written to avoid.
   *
   * `get` answers synchronously once `loaded` is set, so setting the flag
   * before the fetch resolved gave every caller that arrived during the load a
   * confident `null` for a credential that exists. `getAll` hid it: it hands
   * back the live `credentials` object, which is filled in before anyone
   * asserts on it, so only a reader that copies a VALUE out sees the gap.
   */
  test('should not answer null while a lazy load is still in flight', async () => {
    const credService = mockCredentialService({ stripe: { key: 'sk_live' } })
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)

    // Issued in one tick, exactly as `Promise.all` over sibling RPC calls does.
    const results = await Promise.all([
      service.get('stripe'),
      service.get('stripe'),
      service.get('stripe'),
    ])

    for (const [index, result] of results.entries()) {
      assert.deepStrictEqual(
        result,
        { key: 'sk_live' },
        `concurrent reader ${index} lost the credential`
      )
    }
  })

  test('should not answer null during a slow lazy load', async () => {
    const credService: CredentialService = {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
      has: async () => true,
      getAll: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        return { stripe: { key: 'sk_live' } }
      },
    }
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)

    const first = service.get('stripe')
    const second = service.get('stripe')
    assert.deepStrictEqual(await first, { key: 'sk_live' })
    assert.deepStrictEqual(await second, { key: 'sk_live' })
  })

  test('should still take the sync path when there is nothing to load', async () => {
    // Both early returns are settled states, so they must set `loaded` too.
    const service = new PikkuCredentialWireService(
      mockCredentialService({ stripe: { key: '1' } }),
      {}
    )
    await service.getAll()
    assert.ok(
      !(service.getAll() instanceof Promise),
      'expected sync return after an unresolvable user'
    )
  })

  test('getScoped should only return allowed names', async () => {
    const credService = mockCredentialService({
      stripe: { key: '1' },
      github: { token: '2' },
      slack: { webhook: '3' },
    })
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)

    const result = await service.getScoped(['stripe', 'slack'])
    assert.deepStrictEqual(result, {
      stripe: { key: '1' },
      slack: { webhook: '3' },
    })
  })
})

describe('createMiddlewareCredentialWireProps', () => {
  test('should provide setCredential that writes to service', async () => {
    const service = new PikkuCredentialWireService()
    const props = createMiddlewareCredentialWireProps(service)
    props.setCredential('stripe', { apiKey: 'test' })
    const result = await service.getAll()
    assert.deepStrictEqual(result, { stripe: { apiKey: 'test' } })
  })
})

describe('createWireServicesCredentialWireProps', () => {
  test('should provide both setCredential and getCredentials', async () => {
    const service = new PikkuCredentialWireService()
    const props = createWireServicesCredentialWireProps(service)
    props.setCredential('stripe', { apiKey: 'test' })
    const result = await props.getCredentials()
    assert.deepStrictEqual(result, { stripe: { apiKey: 'test' } })
  })

  test('should scope getCredentials when allowedNames provided', async () => {
    const credService = mockCredentialService({
      stripe: { key: '1' },
      github: { token: '2' },
    })
    const wire: PikkuWire = { session: { userId: 'user-1' } as any }
    const service = new PikkuCredentialWireService(credService, wire)
    const props = createWireServicesCredentialWireProps(service, ['stripe'])
    const result = await props.getCredentials()
    assert.deepStrictEqual(result, { stripe: { key: '1' } })
  })
})

/**
 * Type-driven resolution: what a credential IS decides where it is read from,
 * never whether a per-user lookup happened to come back empty. An absence-driven
 * fallback would let an unconnected user read the deployment's own token.
 */
describe('PikkuCredentialWireService type-driven resolution', () => {
  const platformOnly = (creds: Record<string, unknown>): CredentialService => ({
    get: async (name: string, userId?: string) =>
      userId ? null : (creds[name] ?? null),
    set: async () => {},
    delete: async () => {},
    has: async (name: string) => name in creds,
    getAll: async () => ({}),
  })

  test('should load a singleton credential on a wire with no user', async () => {
    const service = new PikkuCredentialWireService(
      platformOnly({ gmailOAuth: { accessToken: 'team' } }),
      {},
      undefined,
      { resolutions: { gmailOAuth: { mode: 'singleton' } } }
    )

    assert.deepStrictEqual(await service.get('gmailOAuth'), {
      accessToken: 'team',
    })
  })

  test('should not let a wire credential read an existing platform value', async () => {
    const service = new PikkuCredentialWireService(
      platformOnly({ gmailOAuth: { accessToken: 'team' } }),
      { session: { userId: 'unconnected-user' } as any },
      undefined,
      { resolutions: { gmailOAuth: { mode: 'wire' } } }
    )

    assert.strictEqual(
      await service.get('gmailOAuth'),
      null,
      'an unconnected user must not inherit the deployment credential'
    )
  })

  test('should resolve a singleton credential under its overridden name', async () => {
    const service = new PikkuCredentialWireService(
      platformOnly({ GMAIL_SUPPORT: { accessToken: 'support' } }),
      {},
      { gmailOAuth: 'GMAIL_SUPPORT' },
      { resolutions: { GMAIL_SUPPORT: { mode: 'singleton' } } }
    )

    assert.deepStrictEqual(await service.get('gmailOAuth'), {
      accessToken: 'support',
    })
  })

  test('should not let a user value stand in for a singleton credential', async () => {
    const split = (
      deployment: Record<string, unknown>,
      user: Record<string, unknown>
    ): CredentialService => ({
      get: async (name: string, userId?: string) =>
        (userId ? user[name] : deployment[name]) ?? null,
      set: async () => {},
      delete: async () => {},
      has: async (name: string) => name in deployment || name in user,
      getAll: async () => user,
    })

    const service = new PikkuCredentialWireService(
      split(
        { gmailOAuth: { accessToken: 'deployment' } },
        { gmailOAuth: { accessToken: 'user' } }
      ),
      { session: { userId: 'user-1' } as any },
      undefined,
      { resolutions: { gmailOAuth: { mode: 'singleton' } } }
    )

    assert.deepStrictEqual(
      await service.get('gmailOAuth'),
      { accessToken: 'deployment' },
      'a value in the user store must not shadow the slot the deployment owns'
    )
  })

  test('should keep a manually set credential over a singleton load', async () => {
    const service = new PikkuCredentialWireService(
      platformOnly({ gmailOAuth: { accessToken: 'team' } }),
      {},
      undefined,
      { resolutions: { gmailOAuth: { mode: 'singleton' } } }
    )

    service.set('gmailOAuth', { accessToken: 'from-middleware' })

    assert.deepStrictEqual(await service.get('gmailOAuth'), {
      accessToken: 'from-middleware',
    })
  })
})

describe('createLazyCredentialWireProps', () => {
  test('builds nothing until a credential accessor is used, and builds once', async () => {
    let built = 0
    const props = createLazyCredentialWireProps(() => {
      built++
      return new PikkuCredentialWireService(
        mockCredentialService({ stripe: 'sk' })
      )
    })
    assert.equal(built, 0)
    assert.equal(typeof props.getCredential, 'function')
    assert.equal(typeof props.getCredentials, 'function')
    assert.equal(typeof props.setCredential, 'function')
    assert.equal(built, 0)
    props.setCredential('github', 'ghp')
    assert.equal(await props.getCredential('github'), 'ghp')
    assert.equal(built, 1)
  })

  test('a credential set before it is read is the one the function sees', async () => {
    const props = createLazyCredentialWireProps(
      () => new PikkuCredentialWireService()
    )
    props.setCredential('a', 1)
    assert.deepEqual(await props.getCredentials(), { a: 1 })
  })

  test('behaves like the eager props for the same service', async () => {
    const make = () =>
      new PikkuCredentialWireService(mockCredentialService({ x: 'y' }), {
        pikkuUserId: 'u1',
      } as PikkuWire)
    const eager = createWireServicesCredentialWireProps(make())
    const lazy = createLazyCredentialWireProps(make)
    assert.deepEqual(await lazy.getCredentials(), await eager.getCredentials())
    assert.equal(await lazy.getCredential('x'), await eager.getCredential('x'))
  })
})
