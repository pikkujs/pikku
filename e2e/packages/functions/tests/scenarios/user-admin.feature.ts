/**
 * User management over RPC — no console required — each capability gated on its
 * own `admin:users:*` scope.
 *
 * The scope on the function is the whole authorization decision. These drive
 * better-auth's internal adapter directly, so there is no second gate on a
 * `user.role` column behind them, and these scenarios are the proof that the
 * one gate that remains actually holds.
 *
 * The capabilities come from `@pikku/addon-admin`, wired in
 * `src/wirings/admin.wirings.ts` as `admin`, so each is reachable as
 * `admin:<function>`. `user-admin-console.feature.ts` drives the same RPCs
 * through a browser.
 *
 * The `admin` virtual user holds the umbrella `admin` scope, which covers every
 * `admin:users:*` leaf by pikku's parent-grant rule. The `guest` virtual user holds
 * only `report-viewer`. The subject is the seeded `target@e2e.test` person
 * rather than the `target` virtual user, because the ban has to be proven against a
 * real password sign-in — which is a thing only a person has.
 */
import { pikkuFeature, pikkuScenario } from '#pikku/scenario'

// The seeded target of the user-management suite, TARGET_USER in
// src/auth-fixtures.ts. A scenario body reads only literal consts, so the two
// fields it needs are written out here.
const TARGET_EMAIL = 'target@e2e.test'
const TARGET_PASSWORD = 'target-password'

const LIST = 'admin:listUsers'
const CREATE = 'admin:createUser'
const BAN = 'admin:setUserBanned'
const REMOVE = 'admin:removeUser'
const SESSIONS = 'admin:revokeUserSessions'
const PASSWORD = 'admin:setUserPassword'

const NEW_USER = {
  email: 'api-lifecycle@e2e.test',
  password: 'api-lifecycle-pass',
  rotated: 'api-lifecycle-rotated',
}

export const userAdminUnscopedCannotBanScenario = pikkuScenario<
  void,
  { status: 403 }
>({
  title: 'A caller without the scope cannot ban',
  description: 'The refusal names admin:users:ban',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const target = await scenario.given(
      'the admin resolves the target',
      'readsUserIdByEmail',
      { email: TARGET_EMAIL },
      { virtualUser: virtualUsers.admin }
    )
    const call = await scenario.when(
      'the guest bans the target',
      'invokesRpcRaw',
      { rpcName: BAN, data: { userId: target.userId, banned: true } },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then(
      'sees it refused',
      'expectsRpcResponse',
      { call, status: 403, contains: ['MissingScopeError', 'admin:users:ban'] },
      { virtualUser: virtualUsers.guest }
    )
    return { status: 403 }
  },
})

export const userAdminUnscopedCannotDeleteScenario = pikkuScenario<
  void,
  { status: 403 }
>({
  title: 'A caller without the scope cannot delete',
  description: 'The refusal names admin:users:remove',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const target = await scenario.given(
      'the admin resolves the target',
      'readsUserIdByEmail',
      { email: TARGET_EMAIL },
      { virtualUser: virtualUsers.admin }
    )
    const call = await scenario.when(
      'the guest deletes the target',
      'invokesRpcRaw',
      { rpcName: REMOVE, data: { userId: target.userId } },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then(
      'sees it refused',
      'expectsRpcResponse',
      { call, status: 403, contains: ['admin:users:remove'] },
      { virtualUser: virtualUsers.guest }
    )
    return { status: 403 }
  },
})

export const userAdminUnscopedCannotRevokeSessionsScenario = pikkuScenario<
  void,
  { status: 403 }
>({
  title: 'A caller without the scope cannot revoke sessions',
  description: 'The refusal names admin:users:sessions',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const target = await scenario.given(
      'the admin resolves the target',
      'readsUserIdByEmail',
      { email: TARGET_EMAIL },
      { virtualUser: virtualUsers.admin }
    )
    const call = await scenario.when(
      'the guest signs the target out everywhere',
      'invokesRpcRaw',
      { rpcName: SESSIONS, data: { userId: target.userId } },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then(
      'sees it refused',
      'expectsRpcResponse',
      { call, status: 403, contains: ['admin:users:sessions'] },
      { virtualUser: virtualUsers.guest }
    )
    return { status: 403 }
  },
})

export const userAdminUnscopedCannotSetPasswordScenario = pikkuScenario<
  void,
  { status: 403 }
>({
  title: 'A caller without the scope cannot set a password',
  description: 'The refusal names admin:users:password',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const target = await scenario.given(
      'the admin resolves the target',
      'readsUserIdByEmail',
      { email: TARGET_EMAIL },
      { virtualUser: virtualUsers.admin }
    )
    const call = await scenario.when(
      'the guest sets the password of the target',
      'invokesRpcRaw',
      {
        rpcName: PASSWORD,
        data: { userId: target.userId, newPassword: 'guest-set-password' },
      },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then(
      'sees it refused',
      'expectsRpcResponse',
      { call, status: 403, contains: ['admin:users:password'] },
      { virtualUser: virtualUsers.guest }
    )
    return { status: 403 }
  },
})

/**
 * The end-to-end proof that a ban reaches better-auth: the RPC's own scope is
 * the only gate, and what the `ban()` plugin writes is what refuses the sign-in.
 * The scenario lifts the ban again so the target is left as it was found.
 */
export const userAdminScopedBanBlocksSignInScenario = pikkuScenario<
  void,
  { restored: true }
>({
  title: 'A scoped caller bans a user, blocking sign-in, then lifts it',
  description: 'The ban reaches better-auth and a real sign-in is refused',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const target = await scenario.given(
      'the admin resolves the target',
      'readsUserIdByEmail',
      { email: TARGET_EMAIL },
      { virtualUser: virtualUsers.admin }
    )

    const banned = await scenario.when(
      'the admin bans the target',
      'invokesRpcRaw',
      {
        rpcName: BAN,
        data: { userId: target.userId, banned: true, reason: 'e2e' },
      },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees the ban accepted',
      'expectsRpcResponse',
      { call: banned, status: 200 },
      { virtualUser: virtualUsers.admin }
    )
    const blocked = await scenario.when(
      'the target tries to sign in',
      'attemptsSignIn',
      { email: TARGET_EMAIL, password: TARGET_PASSWORD }
    )
    await scenario.then('sees it refused', 'expectsSignIn', {
      attempt: blocked,
      accepted: false,
    })

    const lifted = await scenario.when(
      'the admin unbans the target',
      'invokesRpcRaw',
      { rpcName: BAN, data: { userId: target.userId, banned: false } },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees the ban lifted',
      'expectsRpcResponse',
      { call: lifted, status: 200 },
      { virtualUser: virtualUsers.admin }
    )
    const allowed = await scenario.when(
      'the target tries again',
      'attemptsSignIn',
      { email: TARGET_EMAIL, password: TARGET_PASSWORD }
    )
    await scenario.then('sees it accepted', 'expectsSignIn', {
      attempt: allowed,
      accepted: true,
    })
    return { restored: true }
  },
})

export const userAdminScopedRevokesSessionsScenario = pikkuScenario<
  void,
  { status: 200 }
>({
  title: 'A scoped caller signs a user out everywhere',
  description: 'The session revocation reaches better-auth',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const target = await scenario.given(
      'the admin resolves the target',
      'readsUserIdByEmail',
      { email: TARGET_EMAIL },
      { virtualUser: virtualUsers.admin }
    )
    const call = await scenario.when(
      'the admin signs the target out everywhere',
      'invokesRpcRaw',
      { rpcName: SESSIONS, data: { userId: target.userId } },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees it accepted',
      'expectsRpcResponse',
      { call, status: 200 },
      { virtualUser: virtualUsers.admin }
    )
    return { status: 200 }
  },
})

/**
 * Reading the directory must not confer the power to change it. Each capability
 * carries its own leaf, and `users:list` is not a parent of `users:ban`.
 */
export const userAdminListScopeDoesNotConferBanScenario = pikkuScenario<
  void,
  { restored: true }
>({
  title: 'Holding only the list scope does not confer ban',
  description: 'admin:users:list is not a licence to ban',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const target = await scenario.given(
      'the admin resolves the target',
      'readsUserIdByEmail',
      { email: TARGET_EMAIL },
      { virtualUser: virtualUsers.admin }
    )
    const guest = await scenario.given(
      'the guest reads its own id',
      'readsVirtualUserUserId',
      undefined,
      { virtualUser: virtualUsers.guest }
    )

    await scenario.do(
      'grants admin:users:list to the guest',
      'admin:scopeAddScopeToUser',
      { userId: guest.userId, scope: 'admin:users:list' },
      { virtualUser: virtualUsers.admin }
    )
    const call = await scenario.when(
      'the guest bans the target',
      'invokesRpcRaw',
      { rpcName: BAN, data: { userId: target.userId, banned: true } },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then(
      'sees it refused',
      'expectsRpcResponse',
      { call, status: 403, contains: ['admin:users:ban'] },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.do(
      'revokes the scope',
      'admin:scopeRemoveScopeFromUser',
      { userId: guest.userId, scope: 'admin:users:list' },
      { virtualUser: virtualUsers.admin }
    )
    return { restored: true }
  },
})

/**
 * `includeRoles` reaches past the directory into the scope store, so it is
 * gated on `admin:scopes:read` rather than on the scope that opened the
 * directory. Proven with the guest holding exactly `admin:users:list`: the
 * plain listing is served, the same listing asking for roles is refused.
 */
export const userAdminListScopeDoesNotConferRolesScenario = pikkuScenario<
  void,
  { restored: true }
>({
  title: 'Holding only the list scope does not confer roles',
  description: 'admin:users:list lists the directory, it does not read scopes',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const guest = await scenario.given(
      'the guest reads its own id',
      'readsVirtualUserUserId',
      undefined,
      { virtualUser: virtualUsers.guest }
    )
    await scenario.do(
      'grants admin:users:list to the guest',
      'admin:scopeAddScopeToUser',
      { userId: guest.userId, scope: 'admin:users:list' },
      { virtualUser: virtualUsers.admin }
    )

    const listing = await scenario.when(
      'the guest lists the directory',
      'invokesRpcRaw',
      { rpcName: LIST, data: { limit: 5 } },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then(
      'sees it served, counted',
      'expectsRpcResponse',
      { call: listing, status: 200, contains: ['"total"'] },
      { virtualUser: virtualUsers.guest }
    )

    const withRoles = await scenario.when(
      'the guest asks the same listing for roles',
      'invokesRpcRaw',
      { rpcName: LIST, data: { limit: 5, includeRoles: true } },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then(
      'sees it refused',
      'expectsRpcResponse',
      {
        call: withRoles,
        status: 403,
        contains: ['MissingScopeError', 'admin:scopes:read'],
      },
      { virtualUser: virtualUsers.guest }
    )

    await scenario.do(
      'revokes the scope',
      'admin:scopeRemoveScopeFromUser',
      { userId: guest.userId, scope: 'admin:users:list' },
      { virtualUser: virtualUsers.admin }
    )
    return { restored: true }
  },
})

export const userAdminUnscopedCannotCreateScenario = pikkuScenario<
  void,
  { status: 403 }
>({
  title: 'A caller without the scope cannot create a user',
  description: 'The refusal names admin:users:create',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const call = await scenario.when(
      'the guest creates a user',
      'invokesRpcRaw',
      {
        rpcName: CREATE,
        data: { email: 'never-created@e2e.test', password: 'never-created' },
      },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then(
      'sees it refused',
      'expectsRpcResponse',
      {
        call,
        status: 403,
        contains: ['admin:users:create'],
      },
      { virtualUser: virtualUsers.guest }
    )
    return { status: 403 }
  },
})

/**
 * The whole lifecycle over RPC, against the addon.
 *
 * One scenario because the steps are sequential — a password cannot be rotated
 * on a user who has not been created, and a delete cannot be proven without one
 * to delete. Each write is checked against the only thing that cannot be faked:
 * whether the user can actually sign in, and with which password.
 *
 * It ends by deleting the user it made, so a re-run starts where the last one
 * did rather than colliding with its own leftovers.
 */
export const userAdminApiLifecycleScenario = pikkuScenario<
  void,
  { lifecycle: true }
>({
  title: 'The full lifecycle of a user, driven over RPC',
  description:
    'Create, sign in, rotate the password, revoke sessions and delete, through @pikku/addon-admin',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const created = await scenario.when(
      'the admin creates a user',
      'invokesRpcRaw',
      {
        rpcName: CREATE,
        data: { email: NEW_USER.email, password: NEW_USER.password },
      },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees it accepted',
      'expectsRpcResponse',
      { call: created, status: 200 },
      { virtualUser: virtualUsers.admin }
    )

    // Resolving through the directory proves two things at once: the row landed,
    // and it landed as a person rather than something isPerson filters out.
    const target = await scenario.given(
      'the admin resolves the new user',
      'readsUserIdByEmail',
      { email: NEW_USER.email },
      { virtualUser: virtualUsers.admin }
    )

    // A user created without a credential account exists but can never sign in,
    // which is exactly the failure a create that skipped linkAccount produces.
    const firstSignIn = await scenario.when(
      'the new user signs in',
      'attemptsSignIn',
      { email: NEW_USER.email, password: NEW_USER.password }
    )
    await scenario.then('sees it accepted again', 'expectsSignIn', {
      attempt: firstSignIn,
      accepted: true,
    })

    const duplicate = await scenario.when(
      'the admin creates the same email again',
      'invokesRpcRaw',
      {
        rpcName: CREATE,
        data: { email: NEW_USER.email, password: NEW_USER.password },
      },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees the duplicate refused',
      'expectsRpcResponse',
      { call: duplicate, contains: ['already exists'] },
      { virtualUser: virtualUsers.admin }
    )

    const banned = await scenario.when(
      'the admin bans the new user',
      'invokesRpcRaw',
      {
        rpcName: BAN,
        data: { userId: target.userId, banned: true, reason: 'e2e' },
      },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees the ban accepted',
      'expectsRpcResponse',
      { call: banned, status: 200 },
      { virtualUser: virtualUsers.admin }
    )
    const blocked = await scenario.when(
      'the banned user tries to sign in',
      'attemptsSignIn',
      { email: NEW_USER.email, password: NEW_USER.password }
    )
    await scenario.then('sees it refused', 'expectsSignIn', {
      attempt: blocked,
      accepted: false,
    })

    const lifted = await scenario.when(
      'the admin lifts the ban',
      'invokesRpcRaw',
      { rpcName: BAN, data: { userId: target.userId, banned: false } },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees the ban lifted',
      'expectsRpcResponse',
      { call: lifted, status: 200 },
      { virtualUser: virtualUsers.admin }
    )

    const rotation = await scenario.when(
      'the admin rotates the password',
      'invokesRpcRaw',
      {
        rpcName: PASSWORD,
        data: { userId: target.userId, newPassword: NEW_USER.rotated },
      },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees the rotation accepted',
      'expectsRpcResponse',
      { call: rotation, status: 200 },
      { virtualUser: virtualUsers.admin }
    )
    // Both halves matter: a rotation that added a second credential account
    // instead of updating the first leaves the old password working.
    const withOld = await scenario.when(
      'the user tries the old password',
      'attemptsSignIn',
      { email: NEW_USER.email, password: NEW_USER.password }
    )
    await scenario.then('sees it refused again', 'expectsSignIn', {
      attempt: withOld,
      accepted: false,
    })
    const withNew = await scenario.when(
      'the user tries the new password',
      'attemptsSignIn',
      { email: NEW_USER.email, password: NEW_USER.rotated }
    )
    await scenario.then('sees it accepted a third time', 'expectsSignIn', {
      attempt: withNew,
      accepted: true,
    })

    const revoked = await scenario.when(
      'the admin signs the user out everywhere',
      'invokesRpcRaw',
      { rpcName: SESSIONS, data: { userId: target.userId } },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees it accepted a fourth time',
      'expectsRpcResponse',
      { call: revoked, status: 200 },
      { virtualUser: virtualUsers.admin }
    )
    // Revoking sessions is not a ban — the account survives it.
    const afterRevoke = await scenario.when(
      'the user signs in again',
      'attemptsSignIn',
      { email: NEW_USER.email, password: NEW_USER.rotated }
    )
    await scenario.then('sees it accepted a fifth time', 'expectsSignIn', {
      attempt: afterRevoke,
      accepted: true,
    })

    const removed = await scenario.when(
      'the admin deletes the user',
      'invokesRpcRaw',
      { rpcName: REMOVE, data: { userId: target.userId } },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees it accepted a sixth time',
      'expectsRpcResponse',
      { call: removed, status: 200 },
      { virtualUser: virtualUsers.admin }
    )
    const afterDelete = await scenario.when(
      'the deleted user tries to sign in',
      'attemptsSignIn',
      { email: NEW_USER.email, password: NEW_USER.rotated }
    )
    await scenario.then('sees it refused a third time', 'expectsSignIn', {
      attempt: afterDelete,
      accepted: false,
    })

    return { lifecycle: true }
  },
})

/**
 * An administrator cannot lock themselves out.
 *
 * These two guards used to belong to better-auth's `admin()` routes, which knew
 * the caller. Dropping the plugin moved them onto the pikku functions — the only
 * layer that still knows who is asking — so they are worth proving where they
 * now live.
 */
export const userAdminCannotActOnSelfScenario = pikkuScenario<
  void,
  { refused: true }
>({
  title: 'An administrator cannot ban or delete themselves',
  description: 'The self-guards survived the move off better-auth admin()',
  tags: ['scenario', 'user-admin'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const me = await scenario.given(
      'the admin reads its own id',
      'readsVirtualUserUserId',
      undefined,
      { virtualUser: virtualUsers.admin }
    )

    const selfBan = await scenario.when(
      'the admin bans itself',
      'invokesRpcRaw',
      { rpcName: BAN, data: { userId: me.userId, banned: true } },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees it refused',
      'expectsRpcResponse',
      { call: selfBan, contains: ['cannot ban yourself'] },
      { virtualUser: virtualUsers.admin }
    )

    const selfDelete = await scenario.when(
      'the admin deletes itself',
      'invokesRpcRaw',
      { rpcName: REMOVE, data: { userId: me.userId } },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees it refused again',
      'expectsRpcResponse',
      { call: selfDelete, contains: ['cannot delete yourself'] },
      { virtualUser: virtualUsers.admin }
    )

    // The refusals must have been refusals, not a delete that half-happened.
    // Read-only on purpose: revoking the admin's own sessions to prove the
    // point would sign it out of every scenario that runs after this one.
    const stillThere = await scenario.when(
      'the admin reads the directory',
      'invokesRpcRaw',
      { rpcName: LIST, data: {} },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'sees the call accepted',
      'expectsRpcResponse',
      { call: stillThere, status: 200 },
      { virtualUser: virtualUsers.admin }
    )

    return { refused: true }
  },
})

export const userAdminFeature = pikkuFeature({
  name: 'User management',
  description:
    'Each admin:users:* capability is gated on its own scope, and that scope is the only gate',
  tags: ['user-admin'],
  scenarios: [
    userAdminUnscopedCannotBanScenario,
    userAdminUnscopedCannotDeleteScenario,
    userAdminUnscopedCannotRevokeSessionsScenario,
    userAdminUnscopedCannotSetPasswordScenario,
    userAdminUnscopedCannotCreateScenario,
    userAdminScopedBanBlocksSignInScenario,
    userAdminScopedRevokesSessionsScenario,
    userAdminListScopeDoesNotConferBanScenario,
    userAdminListScopeDoesNotConferRolesScenario,
    userAdminApiLifecycleScenario,
    userAdminCannotActOnSelfScenario,
  ],
})
