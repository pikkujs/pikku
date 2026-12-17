import { ConflictError, UnauthorizedError } from '@pikku/core/errors'
import type { CredentialService } from '@pikku/core/services'
import {
  accountFor,
  authorizationUrl,
  digest,
  exchange,
  nonce,
  requestScope,
  revoke,
  type ConnectorFetch,
  type OAuthClient,
} from './oauth.js'
import {
  type Project,
  type Application,
  type Connection,
  assertApplication,
} from './access.js'

export type ConnectionScope = Project & {
  scopeId: string
  application?: Application
}
export type ConnectionLock = <T>(
  scopeId: string,
  run: (scope: ConnectionScope) => Promise<T>
) => Promise<T>

type Account = ConnectionScope & {
  registrationId: string
  binding: string
  userId: string
  connectionId: string
} & (
    | {
        kind: 'pending'
        state: string
        expiresAt: number
        browser?: string
        verifier?: string
      }
    | {
        kind: 'confirm' | 'connected' | 'reconnect'
        account: { id: string; label: string }
        tokens: Awaited<ReturnType<typeof exchange>>
        expiresAt: number
      }
  )
export type ConnectionTarget = { scopeId: string; registrationId: string }
const name = (id: string) => 'business-oauth:' + id.toLowerCase()
const matches = (
  accountRecord: Account,
  scope: ConnectionScope,
  client: OAuthClient
) =>
  accountRecord.registrationId === client.registrationId &&
  accountRecord.binding === client.binding &&
  accountRecord.scopeId === scope.scopeId &&
  accountRecord.projectId === scope.projectId &&
  accountRecord.organizationId === scope.organizationId &&
  accountRecord.application?.stageId === scope.application?.stageId &&
  accountRecord.application?.stageType === scope.application?.stageType
const invalid = () =>
  new UnauthorizedError('This connection request is no longer valid.')

export class OAuthConnections {
  constructor(
    private readonly store: Pick<CredentialService, 'get' | 'set' | 'delete'>,
    private readonly lock: ConnectionLock,
    private readonly clients: Map<string, OAuthClient>,
    private readonly send: ConnectorFetch = fetch
  ) {}

  private async accounts(scopeId: string) {
    return (await this.store.get<Account[]>(name(scopeId))) ?? []
  }

  private run<T>(
    target: ConnectionTarget,
    action: (
      scope: ConnectionScope,
      client: OAuthClient,
      current: Account | undefined,
      save: (accountRecord?: Account) => Promise<void>
    ) => Promise<T>
  ) {
    const client = this.clients.get(target.registrationId)
    if (!client) throw new ConflictError('This connection is unavailable.')
    return this.lock(target.scopeId.toLowerCase(), async (scope) => {
      if (scope.scopeId !== target.scopeId.toLowerCase()) throw invalid()
      const accounts = await this.accounts(scope.scopeId)
      const current = accounts.find(
        (g) => g.registrationId === target.registrationId
      )
      const rest = accounts.filter((g) => g !== current)
      const save = async (accountRecord?: Account) => {
        if (accountRecord)
          await this.store.set(name(scope.scopeId), [...rest, accountRecord])
        else if (rest.length) await this.store.set(name(scope.scopeId), rest)
        else await this.store.delete(name(scope.scopeId))
      }
      return action(scope, client, current, save)
    })
  }

  async status(target: ConnectionTarget, userId: string) {
    if (!this.clients.has(target.registrationId))
      return { state: 'unavailable' as const }
    return this.run(target, async (scope, client, current) => {
      const info = {
        projectId: scope.projectId,
        organizationId: scope.organizationId,
        ...scope.application,
        scopes: [...client.scopes],
        registrationId: client.registrationId,
        credential: client.credential.name,
      }
      if (!current || !matches(current, scope, client))
        return { ...info, state: 'disconnected' as const }
      if (current.kind === 'pending')
        return {
          ...info,
          state:
            current.expiresAt > Date.now()
              ? ('pending' as const)
              : ('disconnected' as const),
        }
      if (current.kind === 'confirm' && current.expiresAt <= Date.now())
        return { ...info, state: 'expired' as const }
      return {
        ...info,
        state: current.kind,
        account: current.account.label,
        ...(current.kind === 'confirm' && current.userId === userId
          ? { confirmationId: current.connectionId }
          : {}),
      }
    })
  }

  start(target: ConnectionTarget, userId: string) {
    return this.run(target, async (scope, client, current, save) => {
      if (current && current.kind !== 'pending')
        throw new ConflictError('Disconnect the existing account first.')
      const state = scope.scopeId + '.' + nonce()
      await save({
        ...scope,
        registrationId: client.registrationId,
        binding: client.binding,
        userId,
        connectionId: nonce(),
        kind: 'pending',
        state: digest(state),
        expiresAt: Date.now() + 600000,
      })
      const start = new URL('start', client.redirectUri)
      start.searchParams.set('state', state)
      return { url: start.href }
    })
  }

  begin(registrationId: string, ticket: string, userId: string, path: string) {
    return this.run(
      { scopeId: requestScope(ticket), registrationId },
      async (scope, client, current, save) => {
        if (
          current?.kind !== 'pending' ||
          current.browser ||
          !matches(current, scope, client) ||
          current.userId !== userId ||
          current.state !== digest(ticket) ||
          current.expiresAt <= Date.now() ||
          path !== new URL('start', client.redirectUri).pathname
        )
          throw invalid()
        const state = scope.scopeId + '.' + nonce()
        const verifier = nonce()
        const browser = nonce()
        await save({
          ...current,
          state: digest(state),
          verifier,
          browser: digest(browser),
        })
        return {
          url: authorizationUrl(client, state, verifier),
          browser,
          state,
        }
      }
    )
  }

  finish(input: {
    registrationId: string
    state: string
    userId: string
    path: string
    browser: string | null
    code?: string
    iss?: string
  }) {
    return this.run(
      {
        scopeId: requestScope(input.state),
        registrationId: input.registrationId,
      },
      async (scope, client, current, save) => {
        if (
          current?.kind !== 'pending' ||
          !matches(current, scope, client) ||
          current.userId !== input.userId ||
          current.expiresAt <= Date.now() ||
          current.state !== digest(input.state) ||
          !current.verifier ||
          !input.browser ||
          current.browser !== digest(input.browser) ||
          input.path !== new URL(client.redirectUri).pathname ||
          (input.iss !== undefined && input.iss !== client.issuer)
        )
          throw invalid()
        await save()
        if (!input.code) return false
        const tokens = await exchange(this.send, client, {
          code: input.code,
          verifier: current.verifier,
        })
        try {
          const account = await accountFor(this.send, client, tokens.access)
          await save({
            ...scope,
            registrationId: client.registrationId,
            userId: input.userId,
            binding: client.binding,
            connectionId: current.connectionId,
            kind: 'confirm',
            tokens,
            account,
            expiresAt: Date.now() + 600000,
          })
          return true
        } catch (error) {
          await revoke(this.send, client, tokens.refresh ?? tokens.access)
          throw error
        }
      }
    )
  }

  confirm(
    target: ConnectionTarget & { confirmationId: string },
    userId: string
  ) {
    return this.run(target, async (scope, client, current, save) => {
      if (
        current?.kind !== 'confirm' ||
        !matches(current, scope, client) ||
        current.userId !== userId ||
        current.connectionId !== target.confirmationId ||
        current.expiresAt <= Date.now()
      )
        throw invalid()
      await save({ ...current, kind: 'connected' })
      return { connected: true }
    })
  }

  async connection(
    target: ConnectionTarget,
    userId: string
  ): Promise<Connection<string>> {
    const snapshot = await this.run(target, async (scope, client, current) => {
      if (
        scope.application ||
        current?.kind !== 'connected' ||
        !matches(current, scope, client) ||
        current.userId !== userId
      )
        throw invalid()
      return {
        id: current.connectionId,
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        credential: client.credential.name,
        scopes: [...client.scopes],
      }
    })
    const key = { ...target }
    return {
      ...snapshot,
      read: () =>
        this.access(key, (_scope, _client, current) => {
          if (current.connectionId !== snapshot.id || current.userId !== userId)
            throw invalid()
        }),
    }
  }

  async withBusinessAccount<T>(
    target: Project &
      Application & {
        purpose: 'application'
        registrationId: string
        credential: string
        scopes: string[]
      },
    use: (access: string) => Promise<T>
  ) {
    const access = await this.access(
      { scopeId: target.stageId, registrationId: target.registrationId },
      (scope, client) => {
        if (!scope.application) throw invalid()
        assertApplication(
          {
            ...scope,
            ...scope.application,
            purpose: 'application',
            credential: client.credential.name,
            scopes: [...client.scopes],
          },
          target
        )
      }
    )
    return use(access)
  }

  private access(
    target: ConnectionTarget,
    check: (
      scope: ConnectionScope,
      client: OAuthClient,
      account: Account
    ) => void
  ) {
    return this.run(target, async (scope, client, current, save) => {
      if (current?.kind !== 'connected' || !matches(current, scope, client))
        throw invalid()
      check(scope, client, current)
      if (
        !current.tokens.expiresAt ||
        current.tokens.expiresAt > Date.now() + 60000
      )
        return current.tokens.access
      await save({ ...current, kind: 'reconnect' })
      if (!current.tokens.refresh)
        throw new ConflictError('Please reconnect the account.')
      const tokens = await exchange(this.send, client, {
        refresh: current.tokens.refresh,
      })
      const account = await accountFor(this.send, client, tokens.access)
      if (account.id !== current.account.id) {
        await revoke(this.send, client, tokens.refresh ?? tokens.access)
        throw invalid()
      }
      await save({ ...current, tokens, account })
      return tokens.access
    })
  }

  private async remove(scopeId: string, registrationId?: string) {
    return this.lock(scopeId.toLowerCase(), async (scope) => {
      if (scope.scopeId !== scopeId.toLowerCase()) throw invalid()
      const accounts = await this.accounts(scope.scopeId)
      const keep = accounts.filter(
        (g) =>
          registrationId !== undefined && g.registrationId !== registrationId
      )
      if (keep.length === accounts.length) return true
      if (keep.length) await this.store.set(name(scope.scopeId), keep)
      else await this.store.delete(name(scope.scopeId))
      const results = await Promise.all(
        accounts
          .filter((g) => !keep.includes(g))
          .map(async (g) => {
            if (g.kind === 'pending') return true
            const client = this.clients.get(g.registrationId)
            if (!client || !matches(g, scope, client)) return false
            return revoke(
              this.send,
              client,
              g.tokens.refresh ?? g.tokens.access
            )
          })
      )
      return results.every(Boolean)
    })
  }

  async disconnect(target: ConnectionTarget) {
    return { revoked: await this.remove(target.scopeId, target.registrationId) }
  }

  disconnectAll(scopeId: string) {
    return this.remove(scopeId)
  }
}
