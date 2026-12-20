import {
  BadRequestError,
  ConflictError,
  InternalServerError,
  NotFoundError,
  NotImplementedError,
} from '@pikku/core/errors'
import { hasScopes } from '@pikku/core/scope'
import { resolveServiceAccount } from './service-account.js'
import type { ScopeService } from '@pikku/core/services'
import { symmetricDecrypt } from 'better-auth/crypto'
import { callAuthApi } from './auth-errors.js'
import type { BetterAuthInstance } from './define-auth.js'

/**
 * Resolves the better-auth instance — `services.auth`. `undefined` when the app
 * wires no auth, which every operation here refuses with an error.
 */
export type AuthGetter = (() => Promise<BetterAuthInstance>) | undefined

/*
 * User administration against better-auth's internal adapter.
 *
 * These are the capabilities better-auth's `admin()` plugin exposed as HTTP
 * endpoints, reimplemented as plain calls so pikku can drop that plugin. The
 * endpoints were never reachable directly — every one sat behind a pikku
 * function with its own `admin:users:*` scope — so all `admin()` contributed
 * was a second gate on `user.role`, a column that had to be projected from the
 * scopes it was checked against. Removing it removes the projection with it,
 * and leaves the scope on each function as the single decision about who may do
 * this.
 *
 * They live here rather than in `@pikku/addon-admin` so a host can drive the
 * same operations from its own functions without taking the addon.
 *
 * Ban state is written here but enforced by the `pikkuBan` plugin, which must
 * be wired for the columns to exist.
 */
/**
 * The issuer better-auth stamps on accounts from providers that have none of
 * their own, for the versions that have the column.
 *
 * From 1.7 a credential account is looked up by its issuer as well as its
 * provider — sign-in, `updatePassword` and `findCredentialAccount` all filter on
 * it — so an account written without one is invisible to every path that would
 * use it, and a user who plainly exists is reported as not found. Before 1.7 the
 * column does not exist and writing it fails the insert, so the field is
 * included only when the resolved schema has it.
 *
 * The value is better-auth's own encoding rather than its exported helper: the
 * helper does not exist in the versions this package still supports.
 */
const CREDENTIAL_ISSUER = 'local:credential'

const credentialIssuerFields = (ctx: any): { issuer?: string } =>
  ctx.tables?.account?.fields?.issuer ? { issuer: CREDENTIAL_ISSUER } : {}

const context = async (auth: AuthGetter) => {
  if (!auth) {
    throw new NotImplementedError(
      'User management requires better-auth to be wired (services.auth is missing)'
    )
  }
  return await (
    await auth()
  ).$context
}

const assertPasswordLength = (ctx: any, password: string) => {
  const { minPasswordLength, maxPasswordLength } = ctx.password.config
  if (password.length < minPasswordLength) {
    throw new BadRequestError(
      `Password must be at least ${minPasswordLength} characters`
    )
  }
  if (password.length > maxPasswordLength) {
    throw new BadRequestError(
      `Password must be at most ${maxPasswordLength} characters`
    )
  }
}

/**
 * Create a user out of band, with a credential account when a password is
 * given. Refuses an email that is already taken.
 *
 * A supplied password is checked against the configured policy even when it is
 * empty — `''` is a password the caller chose, not an omitted one, and the
 * account it would create can never be signed into.
 *
 * The user row and its credential account are two writes with no transaction
 * across them, so a failed link deletes the user it was for. Without that, the
 * caller is left with a passwordless user and every retry fails on the
 * duplicate email instead.
 *
 * For an invite, omit the password and follow with
 * {@link sendAuthUserSignInLink}. The duplicate refusal is a `ConflictError` (409);
 * to treat an existing user as already invited, look them up first with
 * `(await auth()).$context.internalAdapter.findUserByEmail(email)`.
 *
 * @example snippet: betterAuthUserAdmin
 * @example snippet: betterAuthInvite
 */
export const createAuthUser = async (
  auth: AuthGetter,
  { email, password, name }: { email: string; password?: string; name?: string }
): Promise<string> => {
  const ctx = await context(auth)
  const normalized = email.toLowerCase()
  if (password !== undefined) {
    assertPasswordLength(ctx, password)
  }
  if (await ctx.internalAdapter.findUserByEmail(normalized)) {
    throw new ConflictError('A user with that email already exists')
  }

  const user = await ctx.internalAdapter.createUser({
    email: normalized,
    name: name ?? normalized,
    emailVerified: false,
  })
  if (!user) {
    throw new Error('Failed to create user')
  }

  if (password !== undefined) {
    try {
      await ctx.internalAdapter.linkAccount({
        userId: user.id,
        accountId: user.id,
        providerId: 'credential',
        ...credentialIssuerFields(ctx),
        password: await ctx.password.hash(password),
      })
    } catch (error) {
      try {
        await ctx.internalAdapter.deleteUser(user.id)
      } catch (cleanupError) {
        throw new Error(
          `Linking the credential account failed and user ${user.id} could not be removed: it has no password and its email is now taken`,
          { cause: cleanupError }
        )
      }
      throw error
    }
  }

  return user.id
}

/**
 * Set a user's password, creating their credential account if they signed up
 * through a social provider and never had one.
 *
 * @example snippet: betterAuthUserAdmin
 */
export const setAuthUserPassword = async (
  auth: AuthGetter,
  { userId, newPassword }: { userId: string; newPassword: string }
): Promise<void> => {
  const ctx = await context(auth)
  assertPasswordLength(ctx, newPassword)
  if (!(await ctx.internalAdapter.findUserById(userId))) {
    throw new NotFoundError('User not found')
  }

  const hashed = await ctx.password.hash(newPassword)
  const accounts = await ctx.internalAdapter.findAccounts(userId)
  const credential = accounts.find(
    (account: any) => account.providerId === 'credential'
  )
  if (credential) {
    const issuerFields = credentialIssuerFields(ctx)
    if (issuerFields.issuer && credential.issuer !== issuerFields.issuer) {
      await ctx.internalAdapter.updateAccount(credential.id, issuerFields)
    }
    await ctx.internalAdapter.updatePassword(userId, hashed)
  } else {
    await ctx.internalAdapter.createAccount({
      userId,
      accountId: userId,
      providerId: 'credential',
      ...credentialIssuerFields(ctx),
      password: hashed,
    })
  }
}

/**
 * Ban or unban a user. Banning also signs them out everywhere, so the ban takes
 * effect immediately rather than when their current session expires.
 *
 * @example snippet: betterAuthUserAdmin
 */
export const setAuthUserBanned = async (
  auth: AuthGetter,
  {
    userId,
    banned,
    reason,
    expiresInSeconds,
  }: {
    userId: string
    banned: boolean
    reason?: string
    expiresInSeconds?: number
  }
): Promise<void> => {
  const ctx = await context(auth)
  if (!(await ctx.internalAdapter.findUserById(userId))) {
    throw new NotFoundError('User not found')
  }

  if (!banned) {
    await ctx.internalAdapter.updateUser(userId, {
      banned: false,
      banReason: null,
      banExpires: null,
    })
    return
  }

  await ctx.internalAdapter.updateUser(userId, {
    banned: true,
    banReason: reason ?? 'No reason',
    banExpires: expiresInSeconds
      ? new Date(Date.now() + expiresInSeconds * 1000)
      : null,
  })
  await ctx.internalAdapter.deleteUserSessions(userId)
}

/**
 * Delete a user along with their sessions and linked accounts.
 *
 * @example snippet: betterAuthUserAdmin
 */
export const deleteAuthUser = async (
  auth: AuthGetter,
  userId: string
): Promise<void> => {
  const ctx = await context(auth)
  if (!(await ctx.internalAdapter.findUserById(userId))) {
    throw new NotFoundError('User not found')
  }
  await ctx.internalAdapter.deleteUser(userId)
}

/**
 * Sign a user out of every device, leaving the account intact.
 *
 * @example snippet: betterAuthUserAdmin
 */
export const revokeAuthUserSessions = async (
  auth: AuthGetter,
  userId: string
): Promise<void> => {
  const ctx = await context(auth)
  await ctx.internalAdapter.deleteUserSessions(userId)
}

/**
 * Mail a user a magic link they can sign in with.
 *
 * This is the invite: an account created without a password has no credential
 * to sign in with, and `magicLink({ disableSignUp: true })` only ever admits an
 * email that already has a user row — so the link is an invitation by
 * construction rather than by a separate invitation table. Clicking it verifies
 * the address as a side effect.
 *
 * Goes through `auth.api.signInMagicLink` rather than the internal adapter
 * because the token, its expiry and the send are the plugin's, and the endpoint
 * it exposes is the only place they are assembled. The mail goes out through
 * the plugin's `sendMagicLink` callback, so the app's own template is used and
 * the URL is never returned here.
 *
 * `email` is not checked against the directory. The plugin does not check it at
 * send time either: an unknown address is mailed a link, and `disableSignUp`
 * refuses it only when clicked (`new_user_signup_disabled`). An invite therefore
 * creates the user first ({@link createAuthUser}).
 *
 * The link is built from better-auth's `baseURL`. Called from a function there
 * is no request to derive it from, so without `baseURL` in the config (or
 * `BETTER_AUTH_URL`) the send fails with "Invalid URL". `callbackURL` defaults to
 * `/`; anything other than a path or a `trustedOrigins` origin is refused when
 * the link is clicked. The plugin's default `expiresIn` is five minutes, which
 * is too short for an invite.
 *
 * @example snippet: betterAuthUserAdmin
 * @example snippet: betterAuthInvite
 */
export const sendAuthUserSignInLink = async (
  auth: AuthGetter,
  { email, callbackURL }: { email: string; callbackURL?: string }
): Promise<void> => {
  if (!auth) {
    throw new NotImplementedError(
      'Sign-in links require better-auth to be wired (services.auth is missing)'
    )
  }
  const instance = await auth()
  if (typeof instance.api?.signInMagicLink !== 'function') {
    throw new NotImplementedError(
      'Sign-in links require the magicLink() plugin to be wired into better-auth'
    )
  }
  await instance.api.signInMagicLink({
    // The endpoint is declared `requireHeaders: true`, so better-call refuses
    // the call with "Headers is required" before the handler — and the mailer —
    // ever runs. Empty ones satisfy it: the handler reads none, and its CSRF
    // middleware is a no-op without a `request`. Not the caller's own headers,
    // which would hand an admin's cookies to a send made for someone else.
    headers: new Headers(),
    body: {
      email: email.toLowerCase().trim(),
      ...(callbackURL ? { callbackURL } : {}),
    },
  })
}

const pluginOptions = (ctx: any, id: string): any =>
  (ctx.options?.plugins ?? []).find((plugin: any) => plugin?.id === id)?.options

const requirePlugin = (ctx: any, id: string, what: string) => {
  if (!(ctx.options?.plugins ?? []).some((plugin: any) => plugin?.id === id)) {
    throw new NotImplementedError(
      `${what} requires the ${id} plugin to be wired into better-auth`
    )
  }
}

/**
 * Sign a user out of one device. The session is looked up by id and must belong
 * to the user, so an id from another account is refused rather than deleted.
 */
export const revokeAuthUserSession = async (
  auth: AuthGetter,
  { userId, sessionId }: { userId: string; sessionId: string }
): Promise<void> => {
  const ctx = await context(auth)
  // `listSessions` reads wherever sessions live, including secondary storage
  // on its own, which a direct table lookup would not see.
  const sessions: any[] = await ctx.internalAdapter.listSessions(userId)
  const session = sessions.find((candidate) => candidate.id === sessionId)
  if (!session) {
    throw new NotFoundError('Session not found')
  }
  await ctx.internalAdapter.deleteSession(session.token)
}

/**
 * Clear a user's two-step lockout: the failed-attempt count and the lock
 * itself, so they can try their code again.
 */
export const unlockAuthUserTwoFactor = async (
  auth: AuthGetter,
  userId: string
): Promise<void> => {
  const ctx = await context(auth)
  requirePlugin(ctx, 'two-factor', 'Unlocking two-step sign-in')
  await ctx.adapter.updateMany({
    model: 'twoFactor',
    where: [{ field: 'userId', value: userId }],
    update: { failedVerificationCount: 0, lockedUntil: null },
  })
}

/**
 * Remove a user's two-step setup — secret, backup codes and the lockout with
 * them — so they set it up again from scratch.
 */
export const resetAuthUserTwoFactor = async (
  auth: AuthGetter,
  userId: string
): Promise<void> => {
  const ctx = await context(auth)
  requirePlugin(ctx, 'two-factor', 'Resetting two-step sign-in')
  if (!(await ctx.internalAdapter.findUserById(userId))) {
    throw new NotFoundError('User not found')
  }
  await ctx.adapter.deleteMany({
    model: 'twoFactor',
    where: [{ field: 'userId', value: userId }],
  })
  await ctx.internalAdapter.updateUser(userId, { twoFactorEnabled: false })
}

/**
 * How many unused backup codes a user has left, or `undefined` when it cannot
 * be told (the codes are stored in a form this instance cannot read).
 */
export const countAuthTwoFactorBackupCodes = async (
  ctx: any,
  backupCodes: unknown
): Promise<number | undefined> => {
  if (typeof backupCodes !== 'string' || backupCodes === '') {
    return undefined
  }
  try {
    const store = pluginOptions(ctx, 'two-factor')?.backupCodeOptions
      ?.storeBackupCodes
    let json = backupCodes
    if (store === undefined || store === 'encrypted') {
      json = await symmetricDecrypt({
        key: ctx.secretConfig,
        data: backupCodes,
      })
    } else if (typeof store === 'object' && 'decrypt' in store) {
      json = await store.decrypt(backupCodes)
    }
    const codes = JSON.parse(json)
    return Array.isArray(codes) ? codes.length : undefined
  } catch {
    return undefined
  }
}

/**
 * Create an API key for a user through the api-key plugin's own server API, so
 * the key is hashed and stored the way the plugin verifies it. The key is
 * returned once and cannot be read back.
 */
export const createAuthUserApiKey = async (
  auth: AuthGetter,
  {
    userId,
    name,
    expiresInDays,
    scopes,
  }: {
    userId: string
    name: string
    expiresInDays?: number
    scopes?: string[]
  },
  scopeService?: ScopeService
): Promise<{ id: string; key: string; start?: string }> => {
  const ctx = await context(auth)
  requirePlugin(ctx, 'api-key', 'API keys')
  const keyHolder = await ctx.internalAdapter.findUserById(userId)
  if (!keyHolder) throw new NotFoundError('User not found')
  const instance = await auth!()
  let permissions: { pikku: string[] } | undefined
  if (keyHolder.serviceAccountName != null) {
    const account = await resolveServiceAccount(
      instance,
      keyHolder.serviceAccountName,
      scopeService
    )
    if (!account.apiKeys || !account.roles.length || account.userId !== userId)
      throw new BadRequestError('This service account has no API key grant')
    const requested = scopes ?? account.scopes
    if (!requested.every((scope) => hasScopes([scope], account.scopes)))
      throw new BadRequestError(
        'Key scopes exceed the current service account grants'
      )
    permissions = { pikku: requested }
  } else if (scopes !== undefined)
    throw new BadRequestError('Scoped keys require a declared service account')
  const created: any = await callAuthApi(() =>
    (instance.api as any).createApiKey({
      body: {
        userId,
        name,
        ...(permissions ? { permissions } : {}),
        ...(expiresInDays
          ? { expiresIn: Math.round(expiresInDays * 86400) }
          : {}),
      },
    })
  )
  return { id: created.id, key: created.key, start: created.start ?? undefined }
}

/** Revoke one of a user's API keys. The key must be theirs. */
export const revokeAuthUserApiKey = async (
  auth: AuthGetter,
  { userId, keyId }: { userId: string; keyId: string }
): Promise<void> => {
  const ctx = await context(auth)
  requirePlugin(ctx, 'api-key', 'API keys')
  const key = await ctx.adapter.findOne({
    model: 'apikey',
    where: [{ field: 'id', value: keyId }],
  })
  if (!key) {
    const options = pluginOptions(ctx, 'api-key')
    const configs = Array.isArray(options) ? options : [options]
    if (configs.some((c: any) => c?.storage === 'secondary-storage')) {
      // Such a key has no database row to find or check the owner of.
      throw new NotImplementedError(
        'API keys kept only in secondary storage cannot be revoked here'
      )
    }
  }
  if (!key || key.referenceId !== userId) {
    throw new NotFoundError('API key not found')
  }
  // Disable it through the plugin first (under the key's own configuration), so
  // a copy cached in secondary storage stops verifying at once rather than when
  // its TTL runs out; then remove the row.
  const instance = await auth!()
  await callAuthApi(() =>
    (instance.api as any).updateApiKey({
      body: {
        keyId,
        userId,
        enabled: false,
        ...(key.configId ? { configId: key.configId } : {}),
      },
    })
  )
  await ctx.adapter.delete({
    model: 'apikey',
    where: [{ field: 'id', value: keyId }],
  })
}

const MACHINE_EMAIL_DOMAIN = 'machine.invalid'

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'machine'

const requireMachineOwner = async (ctx: any, ownerId: string) => {
  const owner = await ctx.internalAdapter.findUserById(ownerId)
  if (!owner) {
    throw new NotFoundError('Owner not found')
  }
  if (owner.machineUser === true) {
    throw new BadRequestError(
      'A machine user must be owned by a person, not another machine user'
    )
  }
  return owner
}

/**
 * Create a machine user: a user row that is a program, owned by a person. It
 * has no password and no sessions; its address is synthetic and cannot receive
 * mail. Requires the `pikkuMachineUser()` plugin.
 */
export const createAuthMachineUser = async (
  auth: AuthGetter,
  {
    name,
    username,
    ownerId,
  }: { name: string; username?: string; ownerId: string }
): Promise<string> => {
  const ctx = await context(auth)
  requirePlugin(ctx, 'pikku-machine-user', 'Machine users')
  await requireMachineOwner(ctx, ownerId)
  const hasUsername = Boolean(ctx.tables?.user?.fields?.username)
  if (username && hasUsername) {
    const taken = await ctx.adapter.findOne({
      model: 'user',
      where: [{ field: 'username', value: username.toLowerCase() }],
    })
    if (taken) {
      throw new ConflictError('That username is taken')
    }
  }
  const shortId = crypto.randomUUID().slice(0, 8)
  const user = await ctx.internalAdapter.createUser({
    email: `${slugify(name)}-${shortId}@${MACHINE_EMAIL_DOMAIN}`,
    name,
    emailVerified: true,
    machineUser: true,
    machineOwnerId: ownerId,
    ...(username && hasUsername
      ? { username: username.toLowerCase(), displayUsername: username }
      : {}),
  })
  if (!user) {
    throw new InternalServerError('Failed to create machine user')
  }
  return user.id
}

/** Hand a machine user to a different owner. */
export const setAuthMachineUserOwner = async (
  auth: AuthGetter,
  { userId, ownerId }: { userId: string; ownerId: string }
): Promise<void> => {
  const ctx = await context(auth)
  requirePlugin(ctx, 'pikku-machine-user', 'Machine users')
  const user = await ctx.internalAdapter.findUserById(userId)
  if (!user || user.machineUser !== true) {
    throw new NotFoundError('Machine user not found')
  }
  if (user.serviceAccountName != null) {
    throw new BadRequestError(
      'A declared service account has no personal owner'
    )
  }
  await requireMachineOwner(ctx, ownerId)
  await ctx.internalAdapter.updateUser(userId, { machineOwnerId: ownerId })
}
