import type {
  HTTPFunctionMetaInputTypes,
  PikkuHTTPRequest,
  PikkuHTTPResponse,
} from '../http/http.types.js'
import type {
  CorePikkuMiddleware,
  MiddlewareMetadata,
} from '../../middleware/middleware.types.js'
/** A binary channel frame. */
export type BinaryData = ArrayBuffer | Uint8Array

/** Middleware that runs around each channel message. Call `next` with the event to pass it on, with several events to fan it out, or with `null` to drop it. */
export type CorePikkuChannelMiddleware<Services = any, Event = unknown> = (
  services: Services,
  event: Event,
  next: (event: Event | Event[] | null) => Promise<void> | void
) => Promise<void> | void

/** Builds a {@link CorePikkuChannelMiddleware} from configuration, so the same middleware can be reused with different settings. */
export type CorePikkuChannelMiddlewareFactory<
  In = any,
  Services = any,
  Event = unknown,
> = (input: In) => CorePikkuChannelMiddleware<Services, Event>
import type {
  CorePikkuFunction,
  CorePikkuFunctionConfig,
  CorePikkuFunctionSessionless,
  CorePikkuPermission,
} from '../../function/functions.types.js'
import type { RoomDefinition, RoomInput } from './define-room.js'
import type { TraceContext } from '../../trace.js'

/** Options for running a channel connection. They mean the same as the matching {@link RunHTTPWiringOptions}. */
export type RunChannelOptions = Partial<{
  skipUserSession: boolean
  respondWith404: boolean
  coerceDataFromSchema: boolean
  logWarningsForStatusCodes: number[]
  bubbleErrors: boolean
}>

/** The connection a channel runner is handed: its id and, when it came over HTTP, the upgrade request and response. */
export type RunChannelParams<ChannelData> = {
  channelId: string
  request?: PikkuHTTPRequest<ChannelData>
  response?: PikkuHTTPResponse
}

/** Generated metadata for one channel handler: the function it runs and its resolved middleware. */
export interface ChannelMessageMeta {
  pikkuFuncId: string
  packageName?: string
  summary?: string
  description?: string
  errors?: string[]
  tags?: string[]
  middleware?: MiddlewareMetadata[]
}

/** Generated metadata for one wired channel: its route, input schema, handlers and message routing. */
export interface ChannelMeta {
  name: string
  route: string
  params?: string[]
  query?: string[]
  input: string | null
  inputTypes?: HTTPFunctionMetaInputTypes
  connect: ChannelMessageMeta | null
  disconnect: ChannelMessageMeta | null
  message: ChannelMessageMeta | null
  messageWirings: Record<string, Record<string, ChannelMessageMeta>>
  binary?: boolean | null
  /**
   * Whether a connection must carry a session. Absent means the channel did not
   * say, which the runtime treats as requiring one.
   *
   * Recorded so that something deploying or routing in front of this channel can
   * tell a public surface from a private one without reading the generated
   * source: a `wireCLI({ auth: false })` program is reachable by anyone holding
   * the address, and a proxy that does not know that will either guess or gate
   * traffic it was never protecting.
   */
  auth?: boolean
  /** Set when the channel was wired by a messaging rather than declared directly. */
  messaging?: boolean
  summary?: string
  description?: string
  errors?: string[]
  tags?: string[]
  middleware?: MiddlewareMetadata[] // Pre-resolved middleware chain (tag + explicit)
  channelMiddleware?: MiddlewareMetadata[]
}

/** Generated metadata for every wired channel, keyed by name. */
export type ChannelsMeta = Record<string, ChannelMeta>

/** The configuration {@link wireChannel} takes. An app's generated `wireChannel` narrows the function, permission and middleware types to its own. */
export type CoreChannel<
  ChannelData,
  Channel extends string,
  ChannelConnect = CorePikkuFunctionConfig<
    | CorePikkuFunction<void, unknown>
    | CorePikkuFunctionSessionless<void, unknown>,
    CorePikkuPermission<void>,
    CorePikkuMiddleware
  >,
  ChannelDisconnect = CorePikkuFunctionConfig<
    CorePikkuFunction<void, void> | CorePikkuFunctionSessionless<void, void>,
    CorePikkuPermission<void>,
    CorePikkuMiddleware
  >,
  ChannelFunctionMessage = CorePikkuFunctionConfig<
    | CorePikkuFunction<unknown, unknown>
    | CorePikkuFunctionSessionless<unknown, unknown>,
    CorePikkuPermission<unknown>,
    CorePikkuMiddleware
  >,
  PikkuPermission = CorePikkuPermission<RoomInput>,
  PikkuMiddleware = CorePikkuMiddleware,
> = {
  /** Unique across the project. It is how the channel is addressed in `pikku meta` and by the generated client. */
  name: string
  /** The path a client opens the socket on. */
  route: Channel
  /** Ping idle local WebSockets after 10s and close after 30s of silence by default. */
  heartbeat?: boolean | { interval?: string; timeout?: string }
  /** Recover an authenticated channel until its heartbeat deadline. Requires a stable sessionId and sessionStore. */
  resume?: boolean
  /** Room definitions available on this local channel. Membership always requires a user session. */
  rooms?: readonly RoomDefinition<PikkuPermission>[]
  /** Runs once when a client connects, before any message. Its return value is sent as the first message. */
  onConnect?:
    | ChannelConnect
    | {
        func?: ChannelConnect
        middleware?: PikkuMiddleware[]
      }
  /** Runs once after the socket closes, however it closed. Nothing it returns reaches the client. */
  onDisconnect?:
    | ChannelDisconnect
    | {
        func?: ChannelDisconnect
        middleware?: PikkuMiddleware[]
      }
  /** Handles any message that no `onMessageWiring` entry claimed. Without one, an unrouted message is dropped. */
  onMessage?: ChannelFunctionMessage
  /** Routes messages by a key in their payload: the outer key is the field to switch on, the inner key its value. This is how one socket carries many operations. */
  onMessageWiring?: Record<
    string,
    Record<
      string,
      | ChannelFunctionMessage
      | {
          func: ChannelFunctionMessage
          auth?: boolean
          middleware?: PikkuMiddleware[]
        }
    >
  >
  /** Wraps the connection: it runs on connect, where the session is established, not on every message. */
  middleware?: PikkuMiddleware[]
  /** Wraps every message, which is where per-message concerns like rate limiting belong. */
  channelMiddleware?: Array<
    CorePikkuChannelMiddleware | CorePikkuChannelMiddlewareFactory
  >
  /** Whether opening the channel requires a session. Defaults to true — a channel is closed unless it says otherwise. */
  auth?: boolean
  /** Whether this channel carries binary frames. Text frames are still parsed as JSON. */
  binary?: boolean | null
  /** Handles binary frames, which never reach `onMessage` because they are not JSON. Return a value to reply in kind. */
  onBinaryMessage?: (
    services: any,
    data: BinaryData,
    channel: PikkuChannel<ChannelData, any>
  ) => Promise<BinaryData | void> | BinaryData | void
  /** Filters this channel in and out of a build — see the `tags` option on `pikku all`. It has no effect at runtime. */
  tags?: string[]
}

/**
 * The shape of `channel.remote` before generated types narrow it to the app's
 * own functions. Loose on purpose: core cannot know the names.
 */
export type ChannelRemote = (funcName: string, data?: any) => Promise<any>

/**
 * The `channel` part of a function's wire when it runs on a channel: the connection's id and opening data, ways to send to and close it, per-connection state, and `remote` to call the peer.
 *
 * Serverless and resumable local channels use {@link ChannelStore} for state.
 * Ordinary local channels keep state for the lifetime of the socket.
 */
export interface PikkuChannel<
  OpeningData,
  out Out,
  Remote extends (...args: any[]) => any = ChannelRemote,
> {
  channelId: string
  /** Room assertions are scoped to this local authenticated connection. */
  rooms?: {
    get(
      roomId: string,
      instanceId: string
    ): { locks: { assertOwnership(key: string): Promise<number> } }
  }
  // Query parameters or url parameters the channel was created with.
  openingData: OpeningData
  // Fails once the stream has been closed.
  send(data: Out, isBinary?: boolean): Promise<void> | void
  sendBinary(data: BinaryData): Promise<void> | void
  close(): Promise<void> | void
  state: 'initial' | 'open' | 'closed'
  setState<T>(state: T): Promise<void> | void
  getState<T>(): Promise<T | undefined> | T | undefined
  clearState(): Promise<void> | void
  /**
   * Calls a function on the peer at the other end of this connection and waits
   * for its answer — the only way to reach a peer with no address of its own.
   * The peer decides what it answers to; an unregistered name is refused.
   */
  remote: Remote
}

/** The runtime side of one connection: how a channel's sends reach the actual socket. */
export interface PikkuChannelHandler<OpeningData = unknown, Out = unknown> {
  /** The connection's trace. Each message and reverse RPC is a span in it. */
  trace?: TraceContext
  send(message: Out, isBinary?: boolean): Promise<void> | void
  sendBinary(data: BinaryData): Promise<void> | void
  getChannel(): PikkuChannel<OpeningData, Out>
}

/** Creates the {@link PikkuChannelHandler} for a connection. Serverless runtimes pass one so the channel can send back through the platform's API. */
export type PikkuChannelHandlerFactory<OpeningData = unknown, Out = unknown> = (
  channelId: string,
  channelName: string,
  openingData: OpeningData
) => PikkuChannelHandler<OpeningData, Out>
