import type { PikkuChannelHandler } from '../channel.types.js'

/**
 * One published event, as a backend receives it. The payload is serialised
 * once per event, whatever number of channels receive it.
 */
export interface EventHubMessage {
  readonly topic: string
  readonly data: unknown
  readonly isBinary: boolean
  /** The text a text transport sends: strings as they are, anything else as JSON with a bigint written as its decimal string. Throws for a binary message. */
  serialized(): string
}

/**
 * Moves an event to the channels of one transport. A delivery backend never
 * decides who gets an event: the distributor hands it the channels whose
 * subscription names the topic.
 */
export interface EventHubDeliveryBackend {
  /** Names the backend in errors. Unique among the registered delivery backends. */
  readonly name: string
  /** Which kind of channel it delivers to (`ws`, `uws`, `bun`, `sse`, `local`). One backend per transport: two would deliver an event twice. */
  readonly transport: string
  /** Delivers to these channels and returns the ids of the ones it could not reach, which the distributor detaches. */
  deliver(
    message: EventHubMessage,
    channels: readonly PikkuChannelHandler[]
  ): readonly string[] | Promise<readonly string[]>
  /** A channel of this transport was attached. */
  onAttach?(channel: PikkuChannelHandler): void
  /** A channel of this transport was detached. */
  onDetach?(channelId: string): void
}

/** What `services.eventHub` is: publish and nothing else. */
export interface EventHubPublisher {
  /**
   * Publishes to every channel subscribed to `topic`, on this instance and on the
   * others through a relay. The topic must be one a subscribe function can
   * return. `data` is JSON-serialised and not typed per topic.
   */
  publish(
    topic: string,
    data: unknown,
    options?: EventHubPublishOptions
  ): Promise<void>
}

export interface EventHubPublishOptions {
  /** A channel id to skip, usually the publishing channel's own. */
  except?: string
  /** The payload is binary and is sent as it is. */
  isBinary?: boolean
}

/** What a subscribe function was run with, kept so the sweeper can run it again. */
export interface StoredSubscription {
  pikkuFuncId: string
  wireType: string
  wireId: string
  routingProperty?: string
  routerValue?: string
  input: unknown
  session: unknown
  /** The package the function belongs to, `null` for the app, so a re-run finds an addon's function. */
  packageName?: string | null
  /** Unix milliseconds after which the subscription must be re-checked. */
  expiresAt?: number
}

/** A runtime-owned subscription. Its owner supplies the checks and lifetime
 * hooks instead of a generated function. Never serialized into channel state. */
export interface SubscriptionLifecycle {
  owner: PikkuChannelHandler
  recheck(): Promise<boolean>
  onSuspend?(): Promise<void>
  onRemove(revoked: boolean): Promise<void>
}

export type Subscription =
  | StoredSubscription
  | {
      session: unknown
      expiresAt?: number
      lifecycle: SubscriptionLifecycle
    }
export type ActiveSubscription = Subscription & {
  channelId: string
  topic: string
}

/** One open subscription. */
export interface EventHubSubscription extends StoredSubscription {
  channelId: string
  topic: string
}

export interface EventHubDistributorOptions {
  /** The topic patterns a subscribe function can return. Read at each use. Nothing is subscribable or publishable that none of them matches. */
  topics: () => readonly string[]
  /** Told about a relay or inbound failure that must not fail the publisher. */
  onError?: (error: unknown) => void
  /**
   * How often an open SSE stream gets a comment frame (`:`), in milliseconds, so
   * a proxy or a runtime with an idle timeout (Bun closes a connection after 10 s)
   * does not cut a quiet stream. Defaults to 5000; `0` turns it off.
   */
  sseHeartbeatMs?: number
  /**
   * How long a subscription lives when its session cannot be re-read: a session
   * from `mapSession` or `mapKey` carries no resolved-scopes stamp, so the sweeper
   * cannot see a revoked grant. It is dropped at this age and the client
   * reconnects. Defaults to one hour; `0` or `Infinity` means no limit.
   */
  maxSubscriptionLifetime?: number
  /** The clock, in Unix milliseconds. For tests. */
  now?: () => number
}
