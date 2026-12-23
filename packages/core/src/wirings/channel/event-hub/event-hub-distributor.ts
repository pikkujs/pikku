import type { ClusterRelay } from '../../../services/cluster-relay.js'
import type { PikkuChannelHandler } from '../channel.types.js'
import type {
  EventHubDeliveryBackend,
  EventHubDistributorOptions,
  EventHubInbound,
  EventHubInboundEvent,
  EventHubMessage,
  EventHubPublishOptions,
  EventHubPublisher,
  EventHubRegistry,
  EventHubRelayBackend,
  EventHubRelayMap,
  ActiveSubscription,
  Subscription,
  SubscriptionLifecycle,
  StoredSubscription,
} from './event-hub.types.js'
import { OTLP_RUNS_TOPIC } from '../../../otlp/runs/live.js'
import { getDeclaredEventHubTopics } from './runtime.js'
import { matchesTopicPattern, topicPatternsOverlap } from './topic-pattern.js'

/** One hour. */
export const DEFAULT_MAX_SUBSCRIPTION_LIFETIME_MS = 3_600_000

/** Under Bun's 10 s idle timeout with room for one lost frame. */
export const DEFAULT_SSE_HEARTBEAT_MS = 5000

const bigintAsString = (_key: string, value: unknown) =>
  typeof value === 'bigint' ? value.toString() : value

const createMessage = (
  topic: string,
  data: unknown,
  isBinary: boolean
): EventHubMessage => {
  let text: string | undefined
  return {
    topic,
    data,
    isBinary,
    serialized: () => {
      if (isBinary) {
        throw new TypeError(`Event hub message on "${topic}" is binary`)
      }
      text ??=
        typeof data === 'string' ? data : JSON.stringify(data, bigintAsString)
      return text
    },
  }
}

function binaryPayload(data: unknown): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  throw new TypeError('Expected binary event data')
}

/** Topics that never leave this process: no relay carries them out, and none may deliver them in. */
const isLocalOnly = (topic: string): boolean => topic === OTLP_RUNS_TOPIC

interface Attached {
  handler: PikkuChannelHandler
  backend: EventHubDeliveryBackend
  session: unknown
}

class ChannelConnections {
  readonly deliveries = new Map<string, EventHubDeliveryBackend>()
  readonly channels = new Map<string, Attached>()
  readonly hubs = new Set<LocalEventHub>()
}

/** A local hub owns its topic index. Only the socket lifetime is shared. */
export class LocalEventHub {
  private readonly byTopic = new Map<string, Set<string>>()
  private readonly stored = new Map<string, Map<string, Subscription>>()

  constructor(
    protected readonly options: Omit<EventHubDistributorOptions, 'topics'>,
    protected readonly connections = new ChannelConnections()
  ) {
    connections.hubs.add(this)
  }

  createLocalHub(): LocalEventHub {
    return new LocalEventHub(this.options, this.connections)
  }

  protected cluster?: {
    relay: ClusterRelay
    namespace: string
    unsubscribe: () => void
  }

  /** The host owns the relay. Each hub owns only its namespace subscription. */
  async connectRelay(relay: ClusterRelay, namespace: string): Promise<void> {
    if (this.cluster) throw new Error('Event hub already has a cluster relay')
    const unsubscribe = await relay.subscribe(
      namespace,
      async (topic, data) => {
        try {
          await this.receiveClusterMessage(
            createMessage(topic, data, typeof data !== 'string')
          )
        } catch (error) {
          this.options.onError?.(error)
        }
      }
    )
    this.cluster = { relay, namespace, unsubscribe }
  }

  disconnectRelay(): void {
    this.cluster?.unsubscribe()
    this.cluster = undefined
  }

  protected receiveClusterMessage(message: EventHubMessage): Promise<void> {
    return this.deliverLocally(message, undefined)
  }

  protected async forward(message: EventHubMessage): Promise<void> {
    if (!this.cluster) return
    const { relay, namespace } = this.cluster
    try {
      const data = message.isBinary
        ? binaryPayload(message.data)
        : message.serialized()
      await relay.publish(namespace, message.topic, data)
    } catch (error) {
      this.options.onError?.(error)
    }
  }

  /** Visit each subscription with the distributor responsible for revoking it. */
  async forEachSubscription(
    check: (hub: LocalEventHub, sub: ActiveSubscription) => Promise<void>
  ): Promise<void> {
    const pending: Promise<void>[] = []
    for (const hub of this.connections.hubs) {
      for (const sub of hub.subscriptions()) pending.push(check(hub, sub))
    }
    await Promise.all(pending)
  }

  /** The interval between SSE comment frames; `0` means none. */
  get sseHeartbeatMs(): number {
    return this.options.sseHeartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS
  }

  /** Adds the backend that delivers to one transport's channels. Refused when its name or transport is already taken. */
  registerDelivery(backend: EventHubDeliveryBackend): void {
    if (this.connections.deliveries.has(backend.name)) {
      throw new Error(
        `Event hub delivery backend "${backend.name}" is already registered`
      )
    }
    for (const existing of this.connections.deliveries.values()) {
      if (existing.transport === backend.transport) {
        throw new Error(
          `Event hub delivery backend "${backend.name}" cannot be registered: transport "${backend.transport}" is already delivered by "${existing.name}", and two backends would deliver every event twice`
        )
      }
    }
    this.connections.deliveries.set(backend.name, backend)
  }

  /** Makes a connected channel deliverable through `backend`. A channel has one delivery backend for as long as it is attached. */
  attach(
    channel: PikkuChannelHandler,
    backend: EventHubDeliveryBackend,
    session: unknown
  ): void {
    if (this.connections.deliveries.get(backend.name) !== backend) {
      throw new Error(
        `Event hub delivery backend "${backend.name}" is not registered`
      )
    }
    const channelId = channel.getChannel().channelId
    const existing = this.connections.channels.get(channelId)
    if (existing) {
      if (existing.backend !== backend) {
        throw new Error(
          `Event hub channel ${channelId} is already delivered by "${existing.backend.name}"; "${backend.name}" cannot deliver it too`
        )
      }
      return
    }
    this.connections.channels.set(channelId, {
      handler: channel,
      backend,
      session,
    })
    backend.onAttach?.(channel)
  }

  /** A temporary disconnect can retain subscriptions that handle suspension.
   * Passing the owner lets a late expiry release only its own subscriptions. */
  detach(
    channelId: string,
    suspend = false,
    owner?: PikkuChannelHandler
  ): void {
    const attached = this.connections.channels.get(channelId)
    if (attached && (!owner || attached.handler === owner)) {
      this.connections.channels.delete(channelId)
      attached.backend.onDetach?.(channelId)
    }
    for (const hub of this.connections.hubs) {
      for (const [topic, sub] of hub.stored.get(channelId) ?? []) {
        if (
          owner &&
          ('lifecycle' in sub ? sub.lifecycle.owner : attached?.handler) !==
            owner
        )
          continue
        if (suspend && 'lifecycle' in sub && sub.lifecycle.onSuspend)
          void sub.lifecycle
            .onSuspend()
            .catch((error) => this.options.onError?.(error))
        else hub.removeSubscription(channelId, topic)
      }
    }
  }

  /** The registered delivery backend for a transport, for a runtime that attaches its own channels. */
  deliveryFor(transport: string): EventHubDeliveryBackend | undefined {
    for (const backend of this.connections.deliveries.values()) {
      if (backend.transport === transport) return backend
    }
    return undefined
  }

  /** The handler a channel was attached with, for a re-run that needs its wire. */
  channelHandler(channelId: string): PikkuChannelHandler | undefined {
    return this.connections.channels.get(channelId)?.handler
  }

  isAttached(channelId: string): boolean {
    return this.connections.channels.has(channelId)
  }

  /** The runtime must authorize the concrete topic first. */
  addSubscription(
    channelId: string,
    topic: string,
    subscription: Subscription
  ): void {
    if (!this.connections.channels.has(channelId)) {
      throw new Error(`Event hub channel ${channelId} is not attached`)
    }
    if (
      'lifecycle' in subscription &&
      this.channelHandler(channelId) !== subscription.lifecycle.owner
    )
      throw new Error('Invalid subscription owner')
    let channelTopics = this.stored.get(channelId)
    if (!channelTopics) {
      channelTopics = new Map()
      this.stored.set(channelId, channelTopics)
    }
    channelTopics.set(topic, this.withExpiry(subscription))
    let ids = this.byTopic.get(topic)
    if (!ids) {
      ids = new Set()
      this.byTopic.set(topic, ids)
    }
    ids.add(channelId)
  }

  /**
   * A session whose scopes were not resolved from the scope service (`mapSession`,
   * `mapKey`, or none) can never be re-read, so the subscription is given a hard
   * end instead of a re-check.
   */
  private withExpiry(subscription: Subscription): Subscription {
    if (subscription.expiresAt !== undefined) return subscription
    const max =
      this.options.maxSubscriptionLifetime ??
      DEFAULT_MAX_SUBSCRIPTION_LIFETIME_MS
    if (!(max > 0) || max === Infinity) return subscription
    const session = subscription.session as
      { scopesResolvedAt?: number } | undefined
    if (session?.scopesResolvedAt !== undefined) return subscription
    return { ...subscription, expiresAt: this.now() + max }
  }

  /** The current time in Unix milliseconds. */
  now(): number {
    return (this.options.now ?? Date.now)()
  }

  /** Revoke a subscription. Function streams close when the last one ends.
   * Runtime owners handle revocation themselves and may keep the socket open. */
  async dropSubscription(
    channelId: string,
    topic: string,
    expected?: SubscriptionLifecycle
  ): Promise<void> {
    const sub = this.stored.get(channelId)?.get(topic)
    if (
      expected &&
      (!sub || !('lifecycle' in sub) || sub.lifecycle !== expected)
    )
      return
    this.removeSubscription(channelId, topic, true)
    if (sub && 'lifecycle' in sub) return
    for (const hub of this.connections.hubs) {
      if (hub.stored.has(channelId)) return
    }
    const attached = this.connections.channels.get(channelId)
    this.detach(channelId)
    try {
      await attached?.handler.getChannel().close()
    } catch (error) {
      this.options.onError?.(error)
    }
  }

  /** Ends every subscription held by a user, for when their access is withdrawn. Returns how many were dropped. */
  async dropSession(userId: string): Promise<number> {
    let dropped = 0
    for (const hub of this.connections.hubs) {
      for (const sub of hub.subscriptions()) {
        if ((sub.session as { userId?: string } | undefined)?.userId !== userId)
          continue
        await hub.dropSubscription(sub.channelId, sub.topic)
        dropped++
      }
    }
    return dropped
  }

  /** Removes one topic from one channel. */
  removeSubscription(channelId: string, topic: string, revoked = false): void {
    const channelTopics = this.stored.get(channelId)
    const subscription = channelTopics?.get(topic)
    if (!channelTopics || !subscription) return
    channelTopics.delete(topic)
    if (channelTopics.size === 0) this.stored.delete(channelId)
    this.dropTopicEntry(topic, channelId)
    if ('lifecycle' in subscription)
      void subscription.lifecycle
        .onRemove(revoked)
        .catch((error) => this.options.onError?.(error))
  }

  /** Save the inputs needed to reauthorize one socket. Sessions stay on the server. */
  resumableSubscriptions(channelId: string) {
    const result: (Omit<StoredSubscription, 'session'> & { topic: string })[] =
      []
    for (const [topic, subscription] of this.stored.get(channelId) ?? []) {
      if ('lifecycle' in subscription) continue
      const { session: _session, ...rest } = subscription
      result.push({ topic, ...rest })
    }
    return result
  }

  /** Look up one lifecycle without enumerating the topic's subscribers. */
  subscriptionLifecycle(
    channelId: string,
    topic: string
  ): SubscriptionLifecycle | undefined {
    const sub = this.stored.get(channelId)?.get(topic)
    return sub && 'lifecycle' in sub ? sub.lifecycle : undefined
  }

  /** Every subscription and its reauthorization inputs. */
  subscriptions(filter?: string): ActiveSubscription[] {
    if (filter !== undefined) {
      return Array.from(this.byTopic.get(filter) ?? [], (channelId) => ({
        channelId,
        topic: filter,
        ...this.stored.get(channelId)!.get(filter)!,
      }))
    }
    const all: ActiveSubscription[] = []
    for (const [channelId, topics] of this.stored) {
      for (const [topic, record] of topics) {
        all.push({ channelId, topic, ...record })
      }
    }
    return all
  }

  subscriptionCount(): number {
    let count = 0
    for (const topics of this.stored.values()) count += topics.size
    return count
  }

  async publish(
    topic: string,
    data: unknown,
    options: EventHubPublishOptions = {}
  ): Promise<void> {
    const message = createMessage(topic, data, options.isBinary === true)
    await Promise.all([
      this.deliverLocally(message, options.except),
      this.forward(message),
    ])
  }

  protected async deliverLocally(
    message: EventHubMessage,
    except: string | undefined
  ): Promise<void> {
    const ids = this.byTopic.get(message.topic)
    if (!ids) return
    const groups = new Map<EventHubDeliveryBackend, PikkuChannelHandler[]>()
    for (const channelId of ids) {
      if (channelId === except) continue
      const attached = this.connections.channels.get(channelId)
      if (!attached) continue
      const sub = this.stored.get(channelId)?.get(message.topic)
      if (sub && 'lifecycle' in sub && sub.lifecycle.owner !== attached.handler)
        continue
      const group = groups.get(attached.backend)
      if (group) group.push(attached.handler)
      else groups.set(attached.backend, [attached.handler])
    }
    await Promise.all(
      [...groups].map(async ([backend, handlers]) => {
        try {
          for (const failed of await backend.deliver(message, handlers)) {
            const current = this.channelHandler(failed)
            if (current && handlers.includes(current)) this.detach(failed)
          }
        } catch (error) {
          this.options.onError?.(error)
        }
      })
    )
  }

  private dropTopicEntry(topic: string, channelId: string): void {
    const ids = this.byTopic.get(topic)
    if (!ids) return
    ids.delete(channelId)
    if (ids.size === 0) this.byTopic.delete(topic)
  }
}

interface RegisteredRelay {
  relay: EventHubRelayBackend
  topics: readonly string[]
}

/** Application subscriptions are declared by subscribe functions and may span hosts. */
export class EventHubDistributor extends LocalEventHub {
  private readonly relays = new Map<string, RegisteredRelay>()
  private readonly topics: EventHubDistributorOptions['topics']

  constructor({ topics, ...options }: EventHubDistributorOptions) {
    super(options)
    this.topics = topics
  }

  override addSubscription(
    channelId: string,
    topic: string,
    subscription: StoredSubscription
  ): void {
    this.assertDeclared(topic)
    super.addSubscription(channelId, topic, subscription)
  }

  /** App publishers can reach only declared topics, even over a cluster relay. */
  override async publish(
    topic: string,
    data: unknown,
    options: EventHubPublishOptions = {}
  ): Promise<void> {
    this.assertDeclared(topic)
    await super.publish(topic, data, options)
  }

  override async connectRelay(
    relay: ClusterRelay,
    namespace: string
  ): Promise<void> {
    if (this.relays.size)
      throw new Error('clusterRelay overlaps existing eventHubRegistry routes')
    await super.connectRelay(relay, namespace)
  }

  protected override receiveClusterMessage(
    message: EventHubMessage
  ): Promise<void> {
    if (isLocalOnly(message.topic))
      throw new Error('Event hub topic is local to this process')
    this.assertDeclared(message.topic)
    return super.receiveClusterMessage(message)
  }

  /** `services.eventHub`: publish and nothing else. */
  publisher(): EventHubPublisher {
    const publish: EventHubPublisher['publish'] = (topic, data, options) =>
      this.publish(topic, data, options)
    return Object.freeze({ publish })
  }

  /** `services.eventHubRegistry`: add a relay and nothing else. */
  registry(): EventHubRegistry {
    const add = (relay: EventHubRelayBackend, map: EventHubRelayMap) =>
      this.addRelay(relay, map)
    return Object.freeze({ add }) as EventHubRegistry
  }

  /** Detach cluster listeners. The singleton lifecycle stops the shared relay. */
  async close(): Promise<void> {
    for (const hub of this.connections.hubs) hub.disconnectRelay()
    for (const { relay } of this.relays.values()) {
      try {
        await relay.stop?.()
      } catch (error) {
        this.options.onError?.(error)
      }
    }
  }

  private addRelay(
    relay: EventHubRelayBackend & { setMap?: (map: never) => void },
    map: EventHubRelayMap
  ): void {
    if (
      map === null ||
      typeof map !== 'object' ||
      !Array.isArray(map.topics) ||
      map.topics.length === 0
    ) {
      throw new Error(
        `eventHubRegistry.add needs a map naming the topics relay "${relay.name}" carries`
      )
    }
    if (this.cluster)
      throw new Error(
        'eventHubRegistry routes overlap the configured clusterRelay'
      )
    if (this.relays.has(relay.name)) {
      throw new Error(`Event hub relay "${relay.name}" is already registered`)
    }
    for (const [name, existing] of this.relays) {
      for (const mine of map.topics) {
        for (const theirs of existing.topics) {
          if (topicPatternsOverlap(mine, theirs)) {
            throw new Error(
              `Event hub relay "${relay.name}" overlaps relay "${name}" on "${mine}" and "${theirs}": an event on both would be relayed twice`
            )
          }
        }
      }
    }
    relay.setMap?.(map as never)
    const topics = [...map.topics]
    this.relays.set(relay.name, { relay, topics })
    const receive: EventHubInbound = (event) => this.receive(topics, event)
    try {
      const started = relay.start?.(receive)
      if (started) {
        started.catch((error) => this.options.onError?.(error))
      }
    } catch (error) {
      this.options.onError?.(error)
    }
  }

  private async receive(
    relayTopics: readonly string[],
    event: EventHubInboundEvent
  ): Promise<void> {
    try {
      if (isLocalOnly(event.topic)) {
        throw new Error(
          `Event hub dropped an inbound event on "${event.topic}": that topic is local to this process`
        )
      }
      if (
        !relayTopics.some((pattern) =>
          matchesTopicPattern(pattern, event.topic)
        )
      ) {
        throw new Error(
          `Event hub dropped an inbound event on "${event.topic}": the relay does not carry that topic`
        )
      }
      this.assertDeclared(event.topic)
      await this.deliverLocally(
        createMessage(event.topic, event.data, event.isBinary),
        undefined
      )
    } catch (error) {
      this.options.onError?.(error)
    }
  }

  protected override async forward(message: EventHubMessage): Promise<void> {
    if (isLocalOnly(message.topic)) return
    if (this.cluster) return super.forward(message)
    await Promise.all(
      [...this.relays.values()]
        .filter(({ topics }) =>
          topics.some((pattern) => matchesTopicPattern(pattern, message.topic))
        )
        .map(async ({ relay }) => {
          try {
            await relay.forward(message)
          } catch (error) {
            this.options.onError?.(error)
          }
        })
    )
  }

  private assertDeclared(topic: string): void {
    if (!this.topics().some((pattern) => matchesTopicPattern(pattern, topic))) {
      throw new Error(
        `"${topic}" is not a declared event hub topic: no subscribe function can return it`
      )
    }
  }
}

/**
 * Creates the distributor a host holds for the life of the process. Hand
 * `publisher()` and `registry()` to `createSingletonServices` and keep the
 * distributor itself out of services.
 */
export const createEventHubDistributor = (
  options: Partial<EventHubDistributorOptions> = {}
): EventHubDistributor =>
  new EventHubDistributor({
    ...options,
    topics: options.topics ?? getDeclaredEventHubTopics,
  })
