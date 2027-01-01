import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  resetPikkuState,
  pikkuState,
  setSingletonServices,
} from '../../../src/pikku-state.js'
import { assertAgentAuthorized } from '../../../src/wirings/agent/agent-prepare.js'
import { clearPermissionsCache } from '../../../src/permissions.js'
import {
  ForbiddenError,
  MissingScopeError,
  MissingSessionError,
} from '../../../src/errors/errors.js'
import type { CoreAgent } from '../../../src/wirings/agent/agent.types.js'
import type { CoreUserSession } from '../../../src/types/core.types.js'

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
} as any

beforeEach(() => {
  resetPikkuState()
  clearPermissionsCache()
  setSingletonServices({ logger } as any)
})

const addAgent = (
  agentName: string,
  overrides: Partial<CoreAgent> = {}
): CoreAgent => {
  const agent: CoreAgent = {
    name: agentName,
    description: `${agentName} description`,
    goal: `${agentName} goal`,
    instructions: `${agentName} instructions`,
    model: 'test/test-model',
    ...overrides,
  } as CoreAgent

  pikkuState(null, 'agent', 'agents').set(agentName, agent)
  return agent
}

const sessionService = (session: CoreUserSession | undefined) =>
  ({
    get: () => session,
    setInitial: () => {},
    sessionChanged: false,
  }) as any

describe('assertAgentAuthorized', () => {
  test('resolves when the agent declares no authorization and a session exists', async () => {
    const agent = addAgent('open')
    await assertAgentAuthorized(
      agent,
      { sessionService: sessionService({ userId: 'u1' }) },
      null
    )
  })

  test('refuses a session without identity from a custom session service', async () => {
    const agent = addAgent('missing-id', { auth: true })
    await assert.rejects(
      () =>
        assertAgentAuthorized(
          agent,
          { sessionService: sessionService({ userId: ' ' }) },
          null
        ),
      { name: 'InvalidSessionError' }
    )
  })

  test('auth unset requires a session, like any function', async () => {
    const agent = addAgent('default')
    await assert.rejects(
      () =>
        assertAgentAuthorized(
          agent,
          { sessionService: sessionService(undefined) },
          null
        ),
      MissingSessionError
    )
  })

  test('auth: false needs no session', async () => {
    const agent = addAgent('sessionless', { auth: false })
    await assertAgentAuthorized(
      agent,
      { sessionService: sessionService(undefined) },
      null
    )
  })

  test('auth: false resolves with no sessionService at all (cron / queue invocation)', async () => {
    const agent = addAgent('no-session-service', { auth: false })
    await assertAgentAuthorized(agent, {}, null)
  })

  test('throws MissingSessionError when auth is explicitly true and no session exists', async () => {
    const agent = addAgent('needs-session', { auth: true })
    await assert.rejects(
      () =>
        assertAgentAuthorized(
          agent,
          { sessionService: sessionService(undefined) },
          null
        ),
      MissingSessionError
    )
  })

  test('enforces scopes even when auth is not required', async () => {
    const agent = addAgent('scoped-sessionless', {
      auth: false,
      scopes: ['reports:read'],
    })
    await assert.rejects(
      () => assertAgentAuthorized(agent, {}, null),
      MissingScopeError
    )
  })

  test('throws ForbiddenError when the permission group denies', async () => {
    const agent = addAgent('guarded', {
      permissions: { admin: async () => false },
    })
    await assert.rejects(
      () =>
        assertAgentAuthorized(
          agent,
          { sessionService: sessionService({ userId: 'u1' }) },
          null
        ),
      ForbiddenError
    )
  })

  test('resolves when at least one permission branch passes', async () => {
    const agent = addAgent('or-group', {
      permissions: {
        admin: async () => false,
        owner: async () => true,
      },
    })
    await assertAgentAuthorized(
      agent,
      { sessionService: sessionService({ userId: 'u1' }) },
      null
    )
  })

  test('passes the session through to permission functions', async () => {
    let seen: CoreUserSession | undefined
    const agent = addAgent('sees-session', {
      permissions: {
        admin: async (_services: any, _data: any, wire: any) => {
          seen = wire.session
          return true
        },
      },
    })
    await assertAgentAuthorized(
      agent,
      { sessionService: sessionService({ userId: 'u1' }) },
      null
    )
    assert.equal(seen?.userId, 'u1')
  })

  test('throws MissingScopeError when a required scope is not held', async () => {
    const agent = addAgent('scoped', { scopes: ['reports:read'] })
    await assert.rejects(
      () =>
        assertAgentAuthorized(
          agent,
          { sessionService: sessionService({ userId: 'u1', scopes: [] }) },
          null
        ),
      MissingScopeError
    )
  })

  test('resolves when the session holds the required scope', async () => {
    const agent = addAgent('scoped-ok', { scopes: ['reports:read'] })
    await assertAgentAuthorized(
      agent,
      {
        sessionService: sessionService({
          userId: 'u1',
          scopes: ['reports:read'],
        }),
      },
      null
    )
  })

  test('resolves when an ancestor scope grant covers the requirement', async () => {
    const agent = addAgent('scoped-parent', { scopes: ['reports:read'] })
    await assertAgentAuthorized(
      agent,
      {
        sessionService: sessionService({ userId: 'u1', scopes: ['reports'] }),
      },
      null
    )
  })

  test('checks scopes before permissions', async () => {
    let permissionRan = false
    const agent = addAgent('scope-first', {
      scopes: ['reports:read'],
      permissions: {
        admin: async () => {
          permissionRan = true
          return true
        },
      },
    })
    await assert.rejects(
      () =>
        assertAgentAuthorized(
          agent,
          { sessionService: sessionService({ userId: 'u1', scopes: [] }) },
          null
        ),
      MissingScopeError
    )
    assert.equal(permissionRan, false)
  })
})
