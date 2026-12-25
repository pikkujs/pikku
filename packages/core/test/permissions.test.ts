import { describe, test, beforeEach } from 'node:test'
import * as assert from 'node:assert'
import {
  addGlobalPermission,
  runPermissions,
  clearPermissionsCache,
  checkAuthPermissions,
} from '../src/permissions.js'
import { pikkuState, resetPikkuState } from '../src/pikku-state.js'
import { pikkuAuth, pikkuPermission } from '../src/function/functions.types.js'
import { ForbiddenError } from '../src/errors/errors.js'
import type { CoreServices, CoreUserSession } from '../src/types/core.types.js'
import type { CorePermissionGroup } from '../src/function/functions.types.js'

beforeEach(() => {
  resetPikkuState()
  clearPermissionsCache()
})

const mockServices: CoreServices = {
  logger: {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  },
} as any

const mockSession: CoreUserSession = { userId: 'test-user' } as any

const run = (opts: {
  funcPermissions?: CorePermissionGroup | any[]
  data?: any
  wire?: any
  packageName?: string | null
}) =>
  runPermissions({
    funcPermissions: opts.funcPermissions,
    services: mockServices,
    wire: (opts.wire ?? { session: mockSession }) as any,
    data: opts.data ?? {},
    packageName: opts.packageName ?? null,
  })

describe('runPermissions — function permissions (OR gate)', () => {
  test('passes when no permissions are defined', async () => {
    await run({})
  })

  test('passes when at least one group is satisfied (OR)', async () => {
    await run({
      funcPermissions: {
        owner: [async () => false],
        admin: [async () => true],
      },
    })
  })

  test('throws when every group fails', async () => {
    await assert.rejects(
      run({
        funcPermissions: {
          owner: [async () => false],
          admin: [async () => false],
        },
      }),
      { message: 'Permission denied' }
    )
  })

  test('ANDs the entries within a single branch array', async () => {
    await assert.rejects(
      run({ funcPermissions: { grp: [async () => true, async () => false] } }),
      { message: 'Permission denied' }
    )
    await run({
      funcPermissions: { grp: [async () => true, async () => true] },
    })
  })

  test('accepts a bare permission array as a single AND branch', async () => {
    await run({ funcPermissions: [async () => true] })
    await assert.rejects(run({ funcPermissions: [async () => false] }), {
      message: 'Permission denied',
    })
  })

  test('passes request data and wire through to permission functions', async () => {
    let received: any
    const wire = { session: mockSession }
    const data = { hello: 'world' }
    await run({
      funcPermissions: {
        grp: [
          async (services: any, d: any, w: any) => {
            received = { services, d, w }
            return true
          },
        ],
      },
      data,
      wire,
    })
    assert.equal(received.services, mockServices)
    assert.equal(received.d, data)
    assert.equal(received.w, wire)
  })
})

describe('runPermissions — no session', () => {
  const noSession = { session: undefined }
  const refused = () => pikkuAuth(async () => true)
  const skipped = () =>
    pikkuAuth({ skipWithoutSession: true, func: async () => false })
  const skippedPermission = () =>
    pikkuPermission({ skipWithoutSession: true, func: async () => false })

  test('a check with no option refuses', async () => {
    await assert.rejects(
      run({ funcPermissions: { only: refused() }, wire: noSession }),
      ForbiddenError
    )
  })

  test('a skipped check counts as passing', async () => {
    await run({ funcPermissions: { only: skipped() }, wire: noSession })
    await run({
      funcPermissions: { only: skippedPermission() },
      wire: noSession,
    })
  })

  test('a skipped check satisfies an OR key next to a refusing one', async () => {
    await run({
      funcPermissions: { signedIn: refused(), open: skipped() },
      wire: noSession,
    })
  })

  test('a skipped check counts as passing in an AND array', async () => {
    await run({
      funcPermissions: { all: [skipped(), skippedPermission()] },
      wire: noSession,
    })
  })

  test('a skipped check does not rescue a refusing one in an AND array', async () => {
    await assert.rejects(
      run({
        funcPermissions: { all: [skipped(), refused()] },
        wire: noSession,
      }),
      ForbiddenError
    )
  })

  test('a skipped global passes and the function gate still applies', async () => {
    addGlobalPermission([skipped()])
    await run({ wire: noSession })
    await assert.rejects(
      run({ funcPermissions: { only: refused() }, wire: noSession }),
      ForbiddenError
    )
  })

  test('with a session the skipping check runs and can refuse', async () => {
    await assert.rejects(
      run({ funcPermissions: { only: skipped() } }),
      ForbiddenError
    )
  })
})

describe('runPermissions — global permissions (AND gate)', () => {
  test('requires every registered global to pass', async () => {
    addGlobalPermission([async () => true])
    await run({})

    resetPikkuState()
    clearPermissionsCache()
    addGlobalPermission([async () => false])
    await assert.rejects(run({}), { message: 'Permission denied' })
  })

  test('resetPikkuState empties the cache built from the globals it discards', async () => {
    addGlobalPermission([async () => true])
    await run({})

    resetPikkuState()
    ;(pikkuState(null, 'permissions', 'global') as unknown as unknown[]).push(
      async () => false
    )
    await assert.rejects(run({}), { message: 'Permission denied' })
  })

  test('ANDs multiple registered globals', async () => {
    addGlobalPermission([async () => true])
    addGlobalPermission([async () => false])
    await assert.rejects(run({}), { message: 'Permission denied' })
  })

  test('a global group entry ORs internally but must still pass', async () => {
    addGlobalPermission({
      a: [async () => false],
      b: [async () => true],
    } as CorePermissionGroup)
    await run({})
  })
})

describe('runPermissions — gates are independent (no escalation)', () => {
  test('package names that match object keys still enforce root permissions', async () => {
    addGlobalPermission([async () => false])
    await assert.rejects(run({ packageName: 'toString' }), ForbiddenError)
  })

  test('a passing global does NOT satisfy a failing function permission', async () => {
    // The classic escalation bug: a broad global must not grant an admin-only fn.
    addGlobalPermission([async () => true])
    await assert.rejects(
      run({ funcPermissions: { admin: [async () => false] } }),
      { message: 'Permission denied' }
    )
  })

  test('a passing function permission does NOT bypass a failing global', async () => {
    addGlobalPermission([async () => false])
    await assert.rejects(
      run({ funcPermissions: { anyone: [async () => true] } }),
      { message: 'Permission denied' }
    )
  })

  test('passes only when both gates pass', async () => {
    addGlobalPermission([async () => true])
    await run({ funcPermissions: { admin: [async () => true] } })
  })
})

describe('runPermissions — package isolation', () => {
  test('globals are scoped per package', async () => {
    addGlobalPermission([async () => false], 'pkg-a')
    // A different package sees no globals, so it passes.
    await run({ packageName: 'pkg-b' })
    // The registering package is gated.
    await assert.rejects(run({ packageName: 'pkg-a' }), {
      message: 'Permission denied',
    })
  })

  test('a root global applies inside a package too', async () => {
    // The generated `addGlobalPermission` wrapper takes no package argument, so
    // an application's rules always land in the root bucket. If those stopped
    // at the addon boundary, "every request needs a signed-in user" would
    // silently exempt every function an addon contributed.
    addGlobalPermission([async () => false])
    await assert.rejects(run({ packageName: 'pkg-a' }), {
      message: 'Permission denied',
    })
  })

  test('root and package globals both have to pass', async () => {
    addGlobalPermission([async () => true])
    addGlobalPermission([async () => false], 'pkg-a')
    await assert.rejects(run({ packageName: 'pkg-a' }), {
      message: 'Permission denied',
    })
  })

  test('passes when the root and package globals both pass', async () => {
    addGlobalPermission([async () => true])
    addGlobalPermission([async () => true], 'pkg-a')
    await run({ packageName: 'pkg-a' })
  })

  test('a package global does not leak back out to the root', async () => {
    addGlobalPermission([async () => false], 'pkg-a')
    await run({})
  })
})

describe('checkAuthPermissions', () => {
  test('returns true when there are no auth predicates', async () => {
    assert.equal(
      await checkAuthPermissions(undefined, mockSession, mockServices),
      true
    )
  })

  test('honours a global pikkuAuth predicate at filter time', async () => {
    addGlobalPermission([pikkuAuth(async () => false)])
    assert.equal(
      await checkAuthPermissions(undefined, mockSession, mockServices),
      false
    )

    resetPikkuState()
    clearPermissionsCache()
    addGlobalPermission([pikkuAuth(async () => true)])
    assert.equal(
      await checkAuthPermissions(undefined, mockSession, mockServices),
      true
    )
  })

  test('evaluates a live pikkuAuth predicate from the config group', async () => {
    assert.equal(
      await checkAuthPermissions(
        { admin: pikkuAuth(async () => false) as any },
        mockSession,
        mockServices
      ),
      false
    )
    assert.equal(
      await checkAuthPermissions(
        { admin: pikkuAuth(async () => true) as any },
        mockSession,
        mockServices
      ),
      true
    )
  })

  test('ignores data-dependent permissions (no auth marker)', async () => {
    // A bare pikkuPermission carries no __pikkuAuth brand, so it cannot be
    // evaluated at filter time and must not gate the tool list.
    assert.equal(
      await checkAuthPermissions(
        { ownsRow: (async () => false) as any },
        mockSession,
        mockServices
      ),
      true
    )
  })
})
