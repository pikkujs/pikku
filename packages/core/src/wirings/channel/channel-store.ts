import type { StoredSubscription } from './event-hub/event-hub.types.js'

/** A channel persisted between invocations or transports. */
export type Channel<ChannelType = unknown, OpeningData = unknown> = {
  /** Server-assigned identifier of the logical connection. */
  channelId: string
  /** Name declared with wireChannel. */
  channelName: string
  /** Key used to resolve the authenticated user through SessionStore. */
  pikkuUserId?: string
  /** Single-use key bound to a login and resource. Never store the raw key. */
  resumeKeyHash?: string
  /** Last confirmed activity plus the timeout, in epoch milliseconds. */
  resumeUntil?: number
  /** Subscribe inputs for reauthorization. Never persist the session. */
  subscriptions?: Array<Omit<StoredSubscription, 'session'> & { topic: string }>
  /** Transport-specific connection metadata, when provided by the runtime. */
  channelObject?: ChannelType
  /** Validated route and query data from the upgrade request. */
  openingData?: OpeningData
  /** The connection's W3C trace, so every frame continues it. */
  traceparent?: string
}

/**
 * Keeps channel data for local resumption and serverless invocations.
 *
 * It keeps the channel's opening data, its trace, its state, and the
 * `pikkuUserId` of the session established on connect. The session itself is not stored: each
 * message reloads it from the `sessionStore` by that id.
 */
export abstract class ChannelStore<
  ChannelType = unknown,
  OpeningData = unknown,
  TypedChannel = Channel<ChannelType, OpeningData>,
> {
  /**
   * Opt in to resumption. Atomically update only the current owner's channel,
   * or delete it on null. Rotating a key must also check resumeUntil.
   * Implementations must guard state mutations with the same key when supplied.
   */
  updateChannel?(
    channelId: string,
    expectedKeyHash: string,
    changes: Pick<
      Channel,
      'resumeUntil' | 'resumeKeyHash' | 'subscriptions'
    > | null
  ): Promise<boolean> | boolean

  /** Register a connection with its opening data and optional resume fields. */
  public abstract addChannel(
    channel: Channel<ChannelType, OpeningData>
  ): Promise<void> | void
  /** Remove connections and their subscriptions during ordinary cleanup. */
  public abstract removeChannels(channelId: string[]): Promise<void> | void
  /** Associate the authenticated user after connect middleware completes. */
  public abstract setPikkuUserId(
    channelId: string,
    pikkuUserId: string | null
  ): Promise<void> | void
  /** Look up channel metadata by ID. Throws for an unknown connection. */
  public abstract getChannel(
    channelId: string
  ):
    | Promise<TypedChannel & { pikkuUserId?: string }>
    | (TypedChannel & { pikkuUserId?: string })

  /** Persist application state, rejecting a superseded owner when a hash is supplied. */
  public abstract setState(
    channelId: string,
    state: unknown,
    expectedKeyHash?: string
  ): Promise<void> | void
  /** Read the last state set on this channel, or undefined if empty. */
  public abstract getState(
    channelId: string
  ): Promise<unknown | undefined> | unknown | undefined
  /** Clear application state under the same ownership check as setState. */
  public abstract clearState(
    channelId: string,
    expectedKeyHash?: string
  ): Promise<void> | void
}
