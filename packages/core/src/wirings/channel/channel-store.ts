/** A single-use continuation. The JSON payload belongs to the channel runner. */
export interface ChannelCheckpoint {
  version: string
  payload: string
  expiresAt: number
}

/** Conditional writes fence delayed heartbeats and closes from earlier transports. */
export interface ChannelResumptionStore {
  read(id: string): Promise<ChannelCheckpoint | undefined>
  /** Insert if expected is null. Otherwise replace or remove exactly that version. */
  swap(
    id: string,
    expected: string | null,
    next: ChannelCheckpoint | null
  ): Promise<boolean>
}

/** A channel as a {@link ChannelStore} persists it between serverless invocations. */
export type Channel<ChannelType = unknown, OpeningData = unknown> = {
  channelId: string
  channelName: string
  channelObject?: ChannelType
  openingData?: OpeningData
  /** The connection's W3C trace, so every frame continues it. */
  traceparent?: string
}

/**
 * Persists open channels for serverless runtimes, where each connect, message and disconnect runs in a separate invocation.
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
  readonly resumption?: ChannelResumptionStore

  public abstract addChannel(
    channel: Channel<ChannelType, OpeningData>
  ): Promise<void> | void
  public abstract removeChannels(channelId: string[]): Promise<void> | void
  public abstract setPikkuUserId(
    channelId: string,
    pikkuUserId: string | null
  ): Promise<void> | void
  public abstract getChannel(
    channelId: string
  ):
    | Promise<TypedChannel & { pikkuUserId?: string }>
    | (TypedChannel & { pikkuUserId?: string })

  public abstract setState(
    channelId: string,
    state: unknown
  ): Promise<void> | void
  public abstract getState(
    channelId: string
  ): Promise<unknown | undefined> | unknown | undefined
  public abstract clearState(channelId: string): Promise<void> | void
}
