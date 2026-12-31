import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { addonScopeCap } from '../../src/middleware/addon-scope-cap.js'
import { intersectScopes, withLiveScopes } from '../../src/scopes.js'
import { ForbiddenError } from '../../src/errors/errors.js'
import type { CoreUserSession } from '../../src/types/core.types.js'
import {
  PikkuSessionService,
  createMiddlewareSessionWireProps,
} from '../../src/services/user-session-service.js'

const run = async (
  headers: Record<string, string>,
  session: CoreUserSession | undefined,
  roles: Record<string, string[]>
) => {
  const sessions = new PikkuSessionService<CoreUserSession>()
  if (session) sessions.setInitial(session)
  let nextCalled = false
  await addonScopeCap({ resolve: (name) => roles[name] })(
    {} as any,
    {
      ...createMiddlewareSessionWireProps(sessions),
      http: { request: { header: (n: string) => headers[n.toLowerCase()] } },
    } as any,
    async () => {
      nextCalled = true
    }
  )
  return { session: sessions.get(), nextCalled }
}

describe('intersectScopes', () => {
  test('keeps the narrower grant when one side is a wildcard', () => {
    assert.deepEqual(intersectScopes(['invoices:*'], ['invoices:read']), [
      'invoices:read',
    ])
    assert.deepEqual(intersectScopes(['invoices:read'], ['invoices:*']), [
      'invoices:read',
    ])
  })

  test('drops what only one side holds', () => {
    assert.deepEqual(
      intersectScopes(
        ['invoices:read', 'admin'],
        ['invoices:read', 'crm:read']
      ),
      ['invoices:read']
    )
  })

  test('fails closed on nothing held or an empty cap', () => {
    assert.deepEqual(intersectScopes(undefined, ['a']), [])
    assert.deepEqual(intersectScopes(['a'], []), [])
  })
})

describe('addonScopeCap', () => {
  const roles = { invoices: ['invoices:read'] }

  test('narrows an admin to the addon role', async () => {
    const { session, nextCalled } = await run(
      { 'x-pikku-addon': 'invoices' },
      { userId: 'u', scopes: ['admin', 'invoices:*'] },
      roles
    )
    assert.equal(nextCalled, true)
    assert.deepEqual(session?.scopes, ['invoices:read'])
    assert.equal(session?.userId, 'u')
  })

  test('leaves a call that names no addon untouched', async () => {
    const original = { userId: 'u', scopes: ['admin'] }
    const { session } = await run({}, original, roles)
    assert.deepEqual(session, original)
  })

  test('has nothing to narrow without a session', async () => {
    const { session, nextCalled } = await run(
      { 'x-pikku-addon': 'invoices' },
      undefined,
      roles
    )
    assert.equal(nextCalled, true)
    assert.equal(session, undefined)
  })

  test('refuses an addon the host does not know', async () => {
    await assert.rejects(
      run(
        { 'x-pikku-addon': 'ghost' },
        { userId: 'u', scopes: ['admin'] },
        roles
      ),
      ForbiddenError
    )
  })
})

describe('addon roles across scope refresh', () => {
  const view = async (session: CoreUserSession | undefined, role: string[]) =>
    (await run({ 'x-pikku-addon': 'catalogue' }, session, { catalogue: role }))
      .session
  const viewer = () => ({
    userId: 'reader',
    orgId: 'library',
    scopes: ['books:*', 'music:read'],
    scopesResolvedAt: 0,
  })
  const refresh = (session: CoreUserSession | undefined, scopes: string[]) =>
    withLiveScopes(session, {
      resolveScopes: async (userId) => {
        assert.equal(userId, 'reader')
        return scopes
      },
    })

  test('keeps the role through successive reads and honors revocations', async () => {
    const current = await view(viewer(), ['books:read'])
    const first = await refresh(current, ['books:*', 'music:read'])
    assert.deepEqual(first?.scopes, ['books:read'])
    assert.equal(first?.orgId, 'library')
    const second = await refresh(first, ['*'])
    assert.deepEqual(second?.scopes, ['books:read'])
    assert.deepEqual((await refresh(second, ['music:read']))?.scopes, [])
    assert.deepEqual(current?.scopes, ['books:read'])
  })

  test('uses the role itself so members can receive new grants within it', async () => {
    const session = { ...viewer(), scopes: ['music:read'] }
    const current = await view(session, ['books:*'])
    assert.deepEqual(current?.scopes, [])
    assert.deepEqual(
      (await refresh(current, ['books:read', 'music:read']))?.scopes,
      ['books:read']
    )
    const empty = await view(session, [])
    assert.deepEqual((await refresh(empty, ['*']))?.scopes, [])
  })

  test('keeps independent views of the same original session', async () => {
    const session = viewer()
    const role = ['books:read']
    const books = await view(session, role)
    const music = await view(session, ['music:read'])
    role.push('music:read')
    const grants = ['books:*', 'music:read']
    const [a, b, original] = await Promise.all(
      [books, music, session].map((s) => refresh(s, grants))
    )
    assert.deepEqual(a?.scopes, ['books:read'])
    assert.deepEqual(b?.scopes, ['music:read'])
    assert.deepEqual(original?.scopes, grants)
    assert.deepEqual(session, viewer())
    assert.deepEqual(
      Object.keys(books ?? {}).sort(),
      Object.keys(session).sort()
    )
  })

  test('composes successive role limits and leaves unstamped grants authoritative', async () => {
    const first = await view(viewer(), ['books:*'])
    const second = await view(first, ['books:read', 'music:read'])
    assert.deepEqual((await refresh(second, ['*']))?.scopes, ['books:read'])
    const fixed = await view({ userId: 'reader', scopes: ['books:*'] }, [
      'books:read',
    ])
    assert.equal(
      await withLiveScopes(fixed, {
        resolveScopes: async () => assert.fail('fixed scopes'),
      }),
      fixed
    )
  })
})
