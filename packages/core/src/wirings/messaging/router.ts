import {
  assertPlain,
  assertPlainInput,
  parseMessage,
  type MessageOptions,
} from './message.js'
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PayloadTooLargeError,
} from '../../errors/index.js'
import {
  asApplicationSend,
  checkId,
  type EnqueueMessage,
  type MessageCatalog,
} from './registry.js'
import { deliverRouted } from './delivery.js'
import { deliveryFailure, type MessageFailureReason } from './failure.js'

export interface MessagingConnection {
  id: string
  provider: string
  credentialId: string
}
export interface MessageDestination {
  id: string
  connection: string
  target: unknown
}
export interface MessageRoute {
  id: string
  message: string
  destinations: string[]
  when?: { field: string; equals: string | number | boolean }
}
export interface MessagingConfiguration {
  connections: MessagingConnection[]
  destinations: MessageDestination[]
  routes: MessageRoute[]
}

export interface MessageRecord {
  value: string
  dueAt: number | null
  createdAt: number
}
export interface MessagingStore {
  read(
    scope: string,
    id: string
  ): Promise<(MessageRecord & { revision: number }) | undefined>
  compareAndSet(
    scope: string,
    id: string,
    revision: number,
    record: MessageRecord
  ): Promise<boolean>
  list(
    scope: string,
    options: { dueBy?: number; limit: number }
  ): Promise<string[]>
}

export type MessagingAccess =
  'read' | 'configure' | 'send' | 'target' | 'retry' | 'reconcile'
export interface MessageReconciliation {
  outcome: 'accepted' | 'rejected'
  evidenceId: string
}
export interface MessagingGrant {
  scope: string
  principalId: string
  access: MessagingAccess
  message?: string
  destination?: string
  connection?: string
  credentialId?: string
  provider?: string
}

type Status =
  | 'pending'
  | 'leased'
  | 'sending'
  | 'delivered'
  | 'blocked'
  | 'ambiguous'
  | 'rejected'
  | 'failed'
interface Target {
  id: string
  destination: string
  binding: string
  routes: string[]
  content?: unknown
  status: Status
  attempts: number
  dueAt: number
  reference?: string
  reason?: MessageFailureReason
  reviewDigest?: string
  lease?: string
  idempotent: boolean
  history: {
    at: number
    status: Status
    principalId?: string
    reason?: MessageFailureReason
  }[]
}
interface Job {
  principalId: string
  message: string
  fingerprint: string
  targets: Target[]
}
const configKey = 'configuration'
const initial = (): MessagingConfiguration => ({
  connections: [],
  destinations: [],
  routes: [],
})
function unique(rows: { id: string }[]) {
  if (
    !Array.isArray(rows) ||
    rows.length > 1000 ||
    new Set(rows.map((r) => checkId(r.id))).size !== rows.length
  )
    throw new BadRequestError('Invalid messaging configuration')
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(Reflect.get(value, k)))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}
async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical(value))
  )
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('')
}
/**
 * What a delivery remembers of a route it came through. The first leaves out the
 * destinations, so changing who else gets the message does not block this one. The
 * second is all that versions up to 0.12.180 write and compare, for a worker still on one.
 */
const routeDigests = ({ destinations, ...rule }: MessageRoute) => [
  digest(rule),
  digest({ ...rule, destinations }),
]
function match(rule: MessageRoute, message: string, data: unknown) {
  const condition = rule.when
  return (
    rule.message === message &&
    (!condition ||
      (!!data &&
        typeof data === 'object' &&
        Object.hasOwn(data, condition.field) &&
        Reflect.get(data, condition.field) === condition.equals))
  )
}
function targetBinding(config: MessagingConfiguration, id: string) {
  const destination = config.destinations.find((d) => d.id === id)
  const connection = config.connections.find(
    (c) => c.id === destination?.connection
  )
  if (destination && connection) return { destination, connection }
}
function save(job: Job, createdAt: number): MessageRecord {
  const times = job.targets
    .filter(
      (t) =>
        t.status === 'pending' ||
        t.status === 'leased' ||
        t.status === 'sending'
    )
    .map((t) => t.dueAt)
  const value = JSON.stringify(job)
  if (new TextEncoder().encode(value).length > 2_000_000)
    throw new Error('Message delivery too large')
  return { value, createdAt, dueAt: times.length ? Math.min(...times) : null }
}
function transition(
  target: Target,
  status: Status,
  at: number,
  by: { principalId?: string; reason?: MessageFailureReason } = {}
) {
  target.status = status
  target.reason = by.reason
  target.history.push({ at, status, ...by })
  if (
    status === 'delivered' ||
    status === 'blocked' ||
    status === 'ambiguous' ||
    status === 'rejected'
  )
    delete target.content
}

export class MessageRouter {
  private readonly now: () => number
  private readonly scope: string
  private readonly store: MessagingStore
  private readonly authorize: (grant: MessagingGrant) => Promise<boolean>
  constructor(options: {
    scope: string
    store: MessagingStore
    authorize: (grant: MessagingGrant) => Promise<boolean>
    now?: () => number
  }) {
    this.scope = checkId(options.scope)
    this.store = options.store
    this.authorize = options.authorize
    this.now = options.now ?? Date.now
  }
  async can(principalId: string, access: MessagingAccess) {
    return this.authorize({
      scope: this.scope,
      principalId: checkId(principalId),
      access,
    })
  }
  private async require(
    principalId: string,
    access: MessagingAccess,
    detail: Partial<
      Pick<
        MessagingGrant,
        'message' | 'destination' | 'connection' | 'credentialId' | 'provider'
      >
    > = {}
  ) {
    if (
      !(await this.authorize({
        scope: this.scope,
        principalId: checkId(principalId),
        access,
        ...detail,
      }))
    )
      throw new ForbiddenError('Messaging access denied')
  }
  private async settings() {
    const row = await this.store.read(this.scope, configKey)
    return {
      revision: row?.revision ?? 0,
      configuration: row
        ? (JSON.parse(row.value) as MessagingConfiguration)
        : initial(),
    }
  }
  async configuration(principalId: string) {
    await this.require(principalId, 'configure')
    return this.settings()
  }
  async configure(
    catalog: MessageCatalog,
    principalId: string,
    configuration: MessagingConfiguration,
    expectedRevision: number
  ) {
    await this.require(principalId, 'configure')
    assertPlainInput(configuration)
    const snapshot = structuredClone(configuration)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw new BadRequestError('Invalid configuration revision')
    const { connections, destinations, routes } = snapshot
    unique(connections)
    unique(destinations)
    unique(routes)
    for (const c of connections) {
      if (!catalog.providers.has(c.provider))
        throw new BadRequestError('Unknown messaging provider')
      await this.require(principalId, 'configure', {
        connection: c.id,
        provider: c.provider,
        credentialId: checkId(c.credentialId),
      })
    }
    for (const d of destinations) {
      const binding = targetBinding(snapshot, d.id)
      if (!binding) throw new BadRequestError('Unknown messaging connection')
      const provider = catalog.providers.get(binding.connection.provider)!
      try {
        provider.destination(d.target)
      } catch {
        throw new BadRequestError(`Invalid target for destination '${d.id}'`)
      }
    }
    for (const r of routes) {
      if (
        !catalog.definitions.has(r.message) ||
        !Array.isArray(r.destinations) ||
        !r.destinations.length ||
        r.destinations.some((id) => !destinations.some((d) => d.id === id)) ||
        (r.when !== undefined &&
          (!r.when ||
            !checkId(r.when.field) ||
            !['number', 'string', 'boolean'].includes(typeof r.when.equals)))
      )
        throw new BadRequestError('Invalid message route')
    }
    const value = JSON.stringify(snapshot)
    if (value.length > 256000)
      throw new PayloadTooLargeError('Messaging configuration too large')
    if (
      !(await this.store.compareAndSet(
        this.scope,
        configKey,
        expectedRevision,
        { value, dueAt: null, createdAt: this.now() }
      ))
    )
      throw new ConflictError('Messaging configuration conflict')
    return { revision: expectedRevision + 1 }
  }

  sender(principalId: string): EnqueueMessage {
    const enqueue: EnqueueMessage = (catalog, message, data, options) =>
      asApplicationSend(() =>
        this.enqueue(catalog, principalId, message, data, options)
      )
    return Object.assign(enqueue, { idempotent: true })
  }
  async send(
    catalog: MessageCatalog,
    principalId: string,
    message: string,
    data: unknown,
    options: MessageOptions = {}
  ) {
    const definition = catalog.definitions.get(message)
    if (!definition) throw new BadRequestError('Unknown message')
    return this.enqueue(
      catalog,
      principalId,
      message,
      await parseMessage(definition, data),
      options
    )
  }

  private async enqueue(
    catalog: MessageCatalog,
    principalId: string,
    message: string,
    data: unknown,
    options: MessageOptions
  ) {
    const { destination, idempotencyKey } = options
    const definition = catalog.definitions.get(message)
    if (!definition) throw new BadRequestError('Unknown message')
    if (destination !== undefined) checkId(destination)
    await this.require(principalId, 'send', { message })
    if (destination)
      await this.require(principalId, 'target', { message, destination })
    const deliveryId =
      idempotencyKey === undefined
        ? crypto.randomUUID()
        : await digest([this.scope, principalId, checkId(idempotencyKey)])
    const fingerprint = await digest([message, data, destination ?? null])
    const replay = async () => {
      const old = await this.store.read(this.scope, deliveryId)
      if (!old) return false
      if ((JSON.parse(old.value) as Job).fingerprint !== fingerprint)
        throw new ConflictError('Conflicting message idempotency key')
      return true
    }
    if (await replay()) return { deliveryId }
    const { configuration } = await this.settings()
    const routes = configuration.routes.filter((r) => match(r, message, data))
    const recipients = new Set(
      destination ? [destination] : routes.flatMap((r) => r.destinations)
    )
    if (!recipients.size || recipients.size > 100)
      throw new BadRequestError(
        'No matching destinations or fanout exceeds limit'
      )
    const targets: Target[] = []
    const now = this.now()
    const distinct = new Set<string>()
    for (const id of recipients) {
      const binding = targetBinding(configuration, id)
      if (!binding) throw new BadRequestError('Unknown message destination')
      const { connection: c, destination: d } = binding
      await this.require(principalId, 'send', {
        message,
        destination: id,
        connection: c.id,
        provider: c.provider,
        credentialId: c.credentialId,
      })
      const provider = catalog.providers.get(c.provider)
      if (!provider) throw new Error('Unknown messaging provider')
      const address = canonical([c.id, provider.destination(d.target)])
      if (distinct.has(address)) continue
      distinct.add(address)
      const content = provider.content(definition, structuredClone(data))
      assertPlain(content)
      targets.push({
        id: crypto.randomUUID(),
        destination: id,
        binding: await digest(binding),
        routes: destination
          ? []
          : await Promise.all(
              routes
                .filter((r) => r.destinations.includes(id))
                .flatMap(routeDigests)
            ),
        content,
        status: 'pending',
        attempts: 0,
        dueAt: now,
        idempotent: provider.idempotent === true,
        history: [{ status: 'pending', at: now, principalId }],
      })
    }
    const row = save({ principalId, message, fingerprint, targets }, now)
    if (row.value.length > 256000)
      throw new PayloadTooLargeError('Message delivery too large')
    if (
      !(await this.store.compareAndSet(this.scope, deliveryId, 0, row)) &&
      !(await replay())
    )
      throw new ConflictError('Delivery conflict')
    return { deliveryId }
  }
  private async update<T>(
    id: string,
    fn: (job: Job) => T | undefined | Promise<T | undefined>
  ) {
    if (!/^(?:[a-f0-9]{64}|[a-f0-9-]{36})$/.test(checkId(id)))
      throw new BadRequestError('Invalid delivery id')
    for (let i = 0; i < 16; i++) {
      const row = await this.store.read(this.scope, id)
      if (!row) throw new NotFoundError('Unknown delivery')
      const job = JSON.parse(row.value) as Job
      const result = await fn(job)
      if (result === undefined) return
      if (
        await this.store.compareAndSet(
          this.scope,
          id,
          row.revision,
          save(job, row.createdAt)
        )
      )
        return result
    }
    throw new ConflictError('Message delivery conflict')
  }
  async get(principalId: string, id: string) {
    await this.require(principalId, 'read')
    if (!/^(?:[a-f0-9]{64}|[a-f0-9-]{36})$/.test(checkId(id)))
      throw new BadRequestError('Invalid delivery id')
    const row = await this.store.read(this.scope, id)
    if (!row) return
    const job = JSON.parse(row.value) as Job
    return {
      deliveryId: id,
      createdAt: row.createdAt,
      message: job.message,
      principalId: job.principalId,
      targets: job.targets.map(
        ({
          id,
          destination,
          status,
          attempts,
          reference,
          reason,
          history,
        }) => ({
          id,
          destination,
          status,
          attempts,
          reference,
          reason,
          history,
        })
      ),
    }
  }
  async list(principalId: string) {
    await this.require(principalId, 'read')
    const ids = await this.store.list(this.scope, { limit: 100 })
    return Promise.all(ids.map((id) => this.get(principalId, id)))
  }
  async retry(principalId: string, id: string, targetId: string) {
    await this.require(principalId, 'retry')
    await this.update(id, (job) => {
      const target = job.targets.find((t) => t.id === targetId)
      if (!target || target.status !== 'failed' || target.attempts >= 10)
        throw new ConflictError('Delivery cannot be retried')
      target.dueAt = this.now()
      transition(target, 'pending', target.dueAt, { principalId })
      return true
    })
  }
  async reconcile(
    principalId: string,
    id: string,
    targetId: string,
    { outcome, evidenceId }: MessageReconciliation
  ) {
    await this.require(principalId, 'reconcile')
    if (outcome !== 'accepted' && outcome !== 'rejected')
      throw new BadRequestError('Invalid delivery outcome')
    try {
      checkId(evidenceId)
      checkId(targetId)
      checkId(id)
    } catch {
      throw new BadRequestError('Invalid delivery review')
    }
    if (!/^(?:[a-f0-9]{64}|[a-f0-9-]{36})$/.test(id))
      throw new BadRequestError('Invalid delivery id')
    const reviewDigest = await digest([
      this.scope,
      id,
      targetId,
      principalId,
      outcome,
      evidenceId,
    ])
    await this.update(id, async (job) => {
      const target = job.targets.find((t) => t.id === targetId)
      if (!target) throw new ConflictError('No ambiguous delivery')
      await this.require(principalId, 'reconcile', {
        message: job.message,
        destination: target.destination,
      })
      if (target.reviewDigest) {
        if (target.reviewDigest === reviewDigest) return
        throw new ConflictError('Delivery review conflict')
      }
      if (target.status !== 'ambiguous' || target.idempotent)
        throw new ConflictError('No ambiguous delivery')
      delete target.lease
      target.reviewDigest = reviewDigest
      transition(
        target,
        outcome === 'accepted' ? 'delivered' : 'rejected',
        this.now(),
        { principalId }
      )
      return true
    })
  }
  due() {
    return this.store.list(this.scope, { dueBy: this.now(), limit: 100 })
  }

  async dispatch(catalog: MessageCatalog, id: string) {
    const claim = await this.update(id, (job) => {
      const now = this.now()
      const target = job.targets.find(
        (t) =>
          (t.status === 'pending' ||
            t.status === 'leased' ||
            t.status === 'sending') &&
          t.dueAt <= now
      )
      if (!target) return
      if (target.status === 'sending' && !target.idempotent) {
        transition(target, 'ambiguous', now, { reason: 'interrupted' })
        return null
      }
      if (target.attempts >= 10) {
        transition(target, 'failed', now, { reason: 'interrupted' })
        return null
      }
      target.dueAt = now + 60000
      target.lease = crypto.randomUUID()
      if (target.status !== 'leased') transition(target, 'leased', now)
      return { principalId: job.principalId, message: job.message, target }
    })
    if (!claim) return
    const { principalId, message, target } = claim
    const finish = (
      status: Status,
      {
        reference,
        reason,
      }: { reference?: string; reason?: MessageFailureReason }
    ) =>
      this.update(id, (job) => {
        const current = job.targets.find((t) => t.id === target.id)
        if (
          !current ||
          current.lease !== target.lease ||
          current.status !== (status === 'blocked' ? 'leased' : 'sending')
        )
          return
        delete current.lease
        transition(current, status, this.now(), { reason })
        if (reference) current.reference = reference.slice(0, 512)
        if (status === 'pending')
          current.dueAt = this.now() + 1000 * 2 ** current.attempts
        return true
      })
    const { configuration } = await this.settings()
    const binding = targetBinding(configuration, target.destination)
    if (!catalog.definitions.has(message))
      return finish('blocked', { reason: 'message-removed' })
    if (!binding || (await digest(binding)) !== target.binding)
      return finish('blocked', { reason: 'destination-changed' })
    if (target.routes.length) {
      const hashes = await Promise.all(
        configuration.routes
          .filter(
            (r) =>
              r.message === message &&
              r.destinations.includes(target.destination)
          )
          .flatMap(routeDigests)
      )
      if (!hashes.some((h) => target.routes.includes(h)))
        return finish('blocked', { reason: 'route-removed' })
    }
    const c = binding.connection
    const provider = catalog.providers.get(c.provider)
    if (!provider || target.idempotent !== provider.idempotent)
      return finish('blocked', { reason: 'provider-changed' })
    const grant = {
      scope: this.scope,
      principalId,
      message,
      destination: target.destination,
      connection: c.id,
      provider: c.provider,
      credentialId: c.credentialId,
    }
    if (
      !(await this.authorize({
        scope: this.scope,
        principalId,
        message,
        access: 'send',
      })) ||
      !(await this.authorize({ ...grant, access: 'send' })) ||
      (!target.routes.length &&
        !(await this.authorize({ ...grant, access: 'target' })))
    )
      return finish('blocked', { reason: 'not-allowed' })
    const attempt = await this.update(id, (job) => {
      const current = job.targets.find((t) => t.id === target.id)
      const now = this.now()
      if (
        !current ||
        current.status !== 'leased' ||
        current.lease !== target.lease ||
        now >= current.dueAt
      )
        return
      current.attempts++
      current.dueAt = now + 60000
      transition(current, 'sending', now)
      return current.attempts
    })
    if (!attempt) return
    let receipt
    try {
      receipt = await deliverRouted(
        c.provider,
        provider,
        binding.destination.target,
        target.content,
        {
          scope: this.scope,
          connectionId: c.id,
          credentialId: c.credentialId,
          deliveryId: target.id,
        }
      )
    } catch (error) {
      const { reason, notSent } = deliveryFailure(error)
      const status = target.idempotent
        ? attempt >= 5
          ? 'failed'
          : 'pending'
        : notSent
          ? 'failed'
          : 'ambiguous'
      return finish(status, { reason })
    }
    return finish('delivered', { reference: receipt.reference })
  }
}
