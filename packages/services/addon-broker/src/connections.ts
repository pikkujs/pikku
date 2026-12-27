import { decide, type Decisions, type ResearchAction } from './decisions.js'
import { readerInfo } from './research.js'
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
import type { Project, Application, Connection } from './access.js'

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
  membershipId?: string
  decisions?: Decisions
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
    private readonly send: ConnectorFetch = fetch,
    private readonly membership?: (
      scope: ConnectionScope,
      userId: string
    ) => Promise<string | undefined>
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
      const checkMembership = async (account: Account) => {
        if (!this.membership) return
        const id = await this.membership(scope, account.userId)
        if (!id || (account.membershipId && id !== account.membershipId))
          throw invalid()
        return id
      }
      if (
        current &&
        this.membership &&
        (!current.membershipId || !(await checkMembership(current)))
      )
        throw invalid()
      const rest = accounts.filter((g) => g !== current)
      const save = async (accountRecord?: Account) => {
        if (accountRecord) {
          if (this.membership)
            accountRecord.membershipId = await checkMembership(accountRecord)
          await this.store.set(name(scope.scopeId), [...rest, accountRecord])
        } else if (rest.length) await this.store.set(name(scope.scopeId), rest)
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
            membershipId: current.membershipId,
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

  readers() {
    return [...this.clients.values()].flatMap(readerInfo)
  }

  reader(target: ConnectionTarget, policy: string) {
    const client = this.clients.get(target.registrationId)
    if (!client?.research || client.binding !== policy) throw invalid()
    return structuredClone({
      ...client.research,
      credential: client.credential.name,
      scopes: client.scopes,
    })
  }

  async review(
    target: ConnectionTarget & Partial<Project & Application>,
    userId: string,
    purpose: 'research' | 'application',
    operation: string,
    fingerprint: string,
    input: ResearchAction
  ) {
    const key = { ...target }
    const result = await this.run(key, async (scope, client, current, save) => {
      if (
        !userId ||
        current?.kind !== 'connected' ||
        current.userId !== userId ||
        !matches(current, scope, client) ||
        (key.organizationId !== undefined &&
          key.organizationId !== scope.organizationId) ||
        (key.projectId !== undefined && key.projectId !== scope.projectId) ||
        (purpose === 'application'
          ? !scope.application ||
            key.stageId !== scope.application.stageId ||
            key.stageType !== scope.application.stageType ||
            key.organizationId !== scope.organizationId ||
            key.projectId !== scope.projectId
          : Boolean(scope.application))
      )
        throw invalid()
      const { decision, decisions, revision } = decide(
        current.decisions,
        operation,
        fingerprint,
        input
      )
      if (input.action !== 'status') await save({ ...current, decisions })
      return {
        decision,
        revision,
        scope,
        source: {
          id: current.connectionId,
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          credential: client.credential.name,
          scopes: [...client.scopes],
        },
      }
    })
    const { decision, scope, source } = result
    Object.freeze(decision)
    let used = false
    const connection: Connection<string> = {
      ...source,
      read: async () => {
        if (used || decision.state !== 'authorized') throw invalid()
        used = true
        return this.access(key, (_scope, _client, current) => {
          if (
            current.connectionId !== source.id ||
            current.userId !== userId ||
            current.decisions?.revisions?.[digest(operation)] !==
              result.revision ||
            (current.decisions?.rules[digest(operation)] ?? 'ask') !==
              decision.rule
          )
            throw invalid()
        })
      },
    }
    return { decision, scope, connection, send: this.send }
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
        current.tokens.expiresAt >
          Date.now() + (current.tokens.refresh ? 60000 : 0)
      )
        return current.tokens.access
      await save({ ...current, kind: 'reconnect' })
      if (!current.tokens.refresh)
        throw new ConflictError('Please reconnect the account.')
      const tokens = await exchange(this.send, client, {
        refresh: current.tokens.refresh,
      })
      try {
        const account = await accountFor(this.send, client, tokens.access)
        if (account.id !== current.account.id) throw invalid()
        await save({ ...current, tokens, account })
        return tokens.access
      } catch (error) {
        await revoke(this.send, client, tokens.refresh ?? tokens.access)
        throw error
      }
    })
  }

  private async remove(
    scopeId: string,
    registrationId?: string,
    departing?: { organizationId: string; userId: string; membershipId: string }
  ) {
    return this.lock(scopeId.toLowerCase(), async (scope) => {
      if (scope.scopeId !== scopeId.toLowerCase()) throw invalid()
      const accounts = await this.accounts(scope.scopeId)
      const keep = accounts.filter((g) =>
        departing
          ? g.organizationId !== departing.organizationId ||
            g.userId !== departing.userId ||
            (!!g.membershipId && g.membershipId !== departing.membershipId)
          : registrationId !== undefined && g.registrationId !== registrationId
      )
      if (keep.length === accounts.length) return registrationId === undefined
      if (keep.length) await this.store.set(name(scope.scopeId), keep)
      else await this.store.delete(name(scope.scopeId))
      const results = await Promise.all(
        accounts
          .filter((g) => !keep.includes(g))
          .map(async (g) => {
            if (g.kind === 'pending') return registrationId === undefined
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

  disconnectMember(
    scopeId: string,
    departing: { organizationId: string; userId: string; membershipId: string }
  ) {
    return this.remove(scopeId, undefined, departing)
  }

  disconnectAll(scopeId: string) {
    return this.remove(scopeId)
  }
}
