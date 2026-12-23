import { SubscriptionIndex } from './subscription-index.js'
import { LocalRoomSubscriptions } from '../local/room-subscriptions.js'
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
  EventHubSubscription,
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

/** Topics that never leave this process: no relay carries them out, and none may deliver them in. */
const isLocalOnly = (topic: string): boolean => topic === OTLP_RUNS_TOPIC

interface Attached {
  handler: PikkuChannelHandler
  backend: EventHubDeliveryBackend
  session: unknown
  roomDelivery?: Promise<void>
}

interface RegisteredRelay {
  relay: EventHubRelayBackend
  topics: readonly string[]
}

/**
 * The full event hub: the one object that can attach channels and add
 * subscriptions. Only the runtime holds it. Functions get {@link publisher}
 * and apps get {@link registry}, two plain objects with no path back here.
 *
 * Backends only move bytes. A delivery backend sends to the channels of its
 * transport and a relay forwards to other instances; what is subscribed to, and
 * what may be published, is decided here.
 */
export class EventHubDistributor {
  private readonly deliveries = new Map<string, EventHubDeliveryBackend>()
  private readonly relays = new Map<string, RegisteredRelay>()
  private readonly channels = new Map<string, Attached>()
  private readonly stored = new SubscriptionIndex<StoredSubscription>()
  readonly rooms = new LocalRoomSubscriptions(
    (id) => this.channelHandler(id),
    (topic, frame, ids) =>
      this.deliverRoom(createMessage(topic, frame, false), ids),
    (session) => this.expiryFor(session)
  )

  constructor(private readonly options: EventHubDistributorOptions) {}

  /** The interval between SSE comment frames; `0` means none. */
  get sseHeartbeatMs(): number {
    return this.options.sseHeartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS
  }

  /** Adds the backend that delivers to one transport's channels. Refused when its name or transport is already taken. */
  registerDelivery(backend: EventHubDeliveryBackend): void {
    if (this.deliveries.has(backend.name)) {
      throw new Error(
        `Event hub delivery backend "${backend.name}" is already registered`
      )
    }
    for (const existing of this.deliveries.values()) {
      if (existing.transport === backend.transport) {
        throw new Error(
          `Event hub delivery backend "${backend.name}" cannot be registered: transport "${backend.transport}" is already delivered by "${existing.name}", and two backends would deliver every event twice`
        )
      }
    }
    this.deliveries.set(backend.name, backend)
  }

  /** Makes a connected channel deliverable through `backend`. A channel has one delivery backend for as long as it is attached. */
  attach(
    channel: PikkuChannelHandler,
    backend: EventHubDeliveryBackend,
    session: unknown
  ): void {
    if (this.deliveries.get(backend.name) !== backend) {
      throw new Error(
        `Event hub delivery backend "${backend.name}" is not registered`
      )
    }
    const channelId = channel.getChannel().channelId
    const existing = this.channels.get(channelId)
    if (existing) {
      if (existing.backend !== backend) {
        throw new Error(
          `Event hub channel ${channelId} is already delivered by "${existing.backend.name}"; "${backend.name}" cannot deliver it too`
        )
      }
      return
    }
    this.channels.set(channelId, { handler: channel, backend, session })
    backend.onAttach?.(channel)
  }

  /** Forgets a channel and every subscription it holds. Safe to call for a channel that is not attached. */
  detach(channelId: string, suspend = false): void {
    const attached = this.channels.get(channelId)
    for (const topic of this.stored.topics(channelId)?.keys() ?? [])
      this.stored.remove(channelId, topic)
    if (attached) this.rooms.detach(attached.handler, suspend)
    if (attached) {
      this.channels.delete(channelId)
      attached.backend.onDetach?.(channelId)
    }
  }

  /** The registered delivery backend for a transport, for a runtime that attaches its own channels. */
  deliveryFor(transport: string): EventHubDeliveryBackend | undefined {
    for (const backend of this.deliveries.values()) {
      if (backend.transport === transport) return backend
    }
    return undefined
  }

  /** The handler a channel was attached with, for a re-run that needs its wire. */
  channelHandler(channelId: string): PikkuChannelHandler | undefined {
    return this.channels.get(channelId)?.handler
  }

  isAttached(channelId: string): boolean {
    return this.channels.has(channelId)
  }

  /** Subscribes an attached channel to a concrete topic. Called only after a subscribe function returned it. */
  addSubscription(
    channelId: string,
    topic: string,
    subscription: StoredSubscription
  ): void {
    if (!this.channels.has(channelId)) {
      throw new Error(`Event hub channel ${channelId} is not attached`)
    }
    this.assertDeclared(topic)
    const expiresAt =
      subscription.expiresAt ?? this.expiryFor(subscription.session)
    this.stored.set(
      channelId,
      topic,
      expiresAt === undefined ? subscription : { ...subscription, expiresAt }
    )
  }

  /**
   * A session whose scopes were not resolved from the scope service (`mapSession`,
   * `mapKey`, or none) can never be re-read, so the subscription is given a hard
   * end instead of a re-check.
   */
  private expiryFor(value: unknown): number | undefined {
    const max =
      this.options.maxSubscriptionLifetime ??
      DEFAULT_MAX_SUBSCRIPTION_LIFETIME_MS
    if (!(max > 0) || max === Infinity) return undefined
    const session = value as { scopesResolvedAt?: number } | undefined
    if (session?.scopesResolvedAt !== undefined) return undefined
    return this.now() + max
  }

  /** The current time in Unix milliseconds. */
  now(): number {
    return (this.options.now ?? Date.now)()
  }

  /**
   * Ends a subscription. A channel left with none is closed, so a client is not
   * left on a stream that will never carry anything; it reconnects and its
   * subscribe function runs again.
   */
  async dropSubscription(channelId: string, topic: string): Promise<void> {
    this.removeSubscription(channelId, topic)
    if (this.stored.topics(channelId) || this.rooms.has(channelId)) return
    const attached = this.channels.get(channelId)
    this.detach(channelId)
    try {
      await attached?.handler.getChannel().close()
    } catch (error) {
      this.options.onError?.(error)
    }
  }

  /** Ends every subscription held by a user, for when their access is withdrawn. Returns how many were dropped. */
  async dropSession(userId: string): Promise<number> {
    const removed = this.rooms.dropSession(userId)
    const doomed = this.subscriptions().filter(
      (sub) =>
        (sub.session as { userId?: string } | undefined)?.userId === userId
    )
    for (const sub of doomed)
      await this.dropSubscription(sub.channelId, sub.topic)
    return doomed.length + removed
  }

  /** Removes one topic from one channel. */
  removeSubscription(channelId: string, topic: string): void {
    this.stored.remove(channelId, topic)
  }

  /** Save the inputs needed to reauthorize one socket. Sessions stay on the server. */
  resumableSubscriptions(channelId: string) {
    return Array.from(
      this.stored.topics(channelId) ?? [],
      ([topic, { session: _session, ...rest }]) => ({ topic, ...rest })
    )
  }

  /** Every open subscription with what is needed to run its subscribe function again. */
  subscriptions(): EventHubSubscription[] {
    const all: EventHubSubscription[] = []
    for (const [channelId, topics] of this.stored.entries()) {
      for (const [topic, record] of topics) {
        all.push({ channelId, topic, ...record })
      }
    }
    return all
  }

  subscriptionCount(): number {
    let count = 0
    for (const [, topics] of this.stored.entries()) count += topics.size
    return count
  }

  /** Delivers to local subscribers and forwards to the relays whose map names the topic. */
  async publish(
    topic: string,
    data: unknown,
    options: EventHubPublishOptions = {}
  ): Promise<void> {
    this.assertDeclared(topic)
    const message = createMessage(topic, data, options.isBinary === true)
    await Promise.all([
      this.deliverLocally(message, options.except),
      this.forward(message),
    ])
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

  /** Stops every relay. */
  async close(): Promise<void> {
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

  // Enqueue snapshots and changes on the recipient's attachment. A slow
  // backend cannot reorder them or send a queued snapshot to a new owner.
  private deliverRoom(message: EventHubMessage, ids: Iterable<string>) {
    for (const id of ids) {
      const attached = this.channels.get(id)
      if (!attached) continue
      attached.roomDelivery = (attached.roomDelivery ?? Promise.resolve()).then(
        () => {
          if (this.channels.get(id) === attached)
            return this.deliver(attached.backend, message, [attached.handler])
        }
      )
    }
  }

  private async deliver(
    backend: EventHubDeliveryBackend,
    message: EventHubMessage,
    handlers: PikkuChannelHandler[]
  ) {
    try {
      for (const failed of await backend.deliver(message, handlers)) {
        const owner = this.channelHandler(failed)
        if (owner && handlers.includes(owner)) this.detach(failed)
      }
    } catch (error) {
      this.options.onError?.(error)
    }
  }

  private async deliverLocally(
    message: EventHubMessage,
    except: string | undefined
  ): Promise<void> {
    const ids = this.stored.subscribers(message.topic)
    if (!ids) return
    const groups = new Map<EventHubDeliveryBackend, PikkuChannelHandler[]>()
    for (const channelId of ids) {
      if (channelId === except) continue
      const attached = this.channels.get(channelId)
      if (!attached) continue
      const group = groups.get(attached.backend)
      if (group) group.push(attached.handler)
      else groups.set(attached.backend, [attached.handler])
    }
    await Promise.all(
      [...groups].map(([backend, handlers]) =>
        this.deliver(backend, message, handlers)
      )
    )
  }

  private async forward(message: EventHubMessage): Promise<void> {
    if (isLocalOnly(message.topic)) return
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
    if (
      !this.options
        .topics()
        .some((pattern) => matchesTopicPattern(pattern, topic))
    ) {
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
