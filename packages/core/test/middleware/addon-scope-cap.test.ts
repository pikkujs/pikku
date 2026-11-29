import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { addonScopeCap } from '../../src/middleware/addon-scope-cap.js'
import { intersectScopes } from '../../src/scopes.js'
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
