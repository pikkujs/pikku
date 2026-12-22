import type {
  CommonWireMeta,
  CoreSingletonServices,
  PikkuWire,
  SecretlessServices,
} from '../../types/core.types.js'
import type { CorePikkuMiddlewareGroup } from '../../middleware/middleware.types.js'
import type {
  CorePikkuFunctionConfig,
  CorePikkuPermission,
} from '../../function/functions.types.js'
import type { OutboundAdapter } from './registry.js'
import type { PikkuHTTPRequest } from '../http/http.types.js'

/** A file or media item carried with an incoming message or a reply. */
export interface MessagingAttachment {
  /** Media category supplied by the platform. */
  type: string
  /** Remote location when the platform hosts the file. */
  url?: string
  /** File bytes for inline uploads. */
  data?: ArrayBuffer | Uint8Array
  /** Media type of the bytes. */
  mimeType?: string
  /** Display name for the file. */
  filename?: string
}

/**
 * A normalized inbound message identifies who sent it, in which
 * conversation, and what they said.
 */
export interface InboundMessage {
  /** Platform-specific: a phone number, a Slack user id, and so on. */
  senderId: string
  /** What they said, as plain text, with the provider's markup stripped. */
  text: string
  /** The provider's own event, untouched, for anything this shape drops. */
  raw: unknown
  /** Files and media that came with the message. */
  attachments?: MessagingAttachment[]
  /** Each adapter can require its own fields by extending this message. */
  metadata?: Record<string, unknown>
}

/**
 * A reply can contain plain text or the provider's
 * own rich content.
 */
export interface OutboundMessage<RichContent extends object = never> {
  /** The reply as plain text. Every provider can render this. */
  text?: string
  /** Supplied by a provider-specific reply type, e.g. Slack Block Kit. */
  richContent?: RichContent
  /** Files and media to send alongside. */
  attachments?: MessagingAttachment[]
}

/**
 * What a messaging registration's `verifyWebhook` returns — verified, with the response the
 * provider expects back, or not.
 */
export type WebhookVerificationResult =
  | {
      /** True when the request really came from the provider. */
      verified: true
      /** What to echo back, e.g. Meta's hub.challenge. */
      response: unknown
    }
  | {
      /** False when the signature or challenge did not check out. */
      verified: false
    }

/**
 * What a messaging integration implements: parse an incoming event into a
 * message, send one back, and open and close the connection.
 */
export interface MessagingAdapter<
  Input extends InboundMessage = InboundMessage,
  Reply extends OutboundMessage<object> = OutboundMessage,
> {
  /** Identifies the platform in wirings and logs, e.g. `'slack'`. */
  name: string
  /** Return null to ignore the event, e.g. a delivery receipt. */
  parse(data: unknown): Input | null
  /** The original message carries conversation context, such as a channel or thread. */
  send(senderId: string, message: Reply, inbound: Input): Promise<void>
  /** Called by MessagingService.start(); must call onMessage per incoming event. */
  init(onMessage: (data: unknown) => Promise<void>): Promise<void>
  /** Called by MessagingService.stop(); release the connection init() opened. */
  close(): Promise<void>
  /** Receives the GET query params, or the POST body when called from the POST handler. */
  verifyWebhook?(
    data: unknown,
    request?: PikkuHTTPRequest
  ): WebhookVerificationResult | Promise<WebhookVerificationResult>
}

/** Builds a messaging adapter from the singleton services, for an adapter that needs a token or client. Called once per registration. */
export type MessagingAdapterFactory<
  Adapter extends MessagingAdapter = MessagingAdapter,
  Services = CoreSingletonServices,
> = (services: Services) => Adapter | Promise<Adapter>

/** Conversation context available on wire.messaging while handling an inbound message. */
export interface PikkuMessaging<
  Reply extends OutboundMessage<object> = OutboundMessage,
> {
  /** Registration that received the message. */
  name: string
  /** Sender identity reported by the platform. */
  senderId: string
  /** Messaging platform or adapter name. */
  platform: string
  /** Send a reply to the originating conversation. */
  reply(msg: Reply): Promise<void>
}

/** 'webhook' the platform POSTs to us, 'websocket' the client connects to us, 'listener' no route at all. */
export type MessagingTransportType = 'webhook' | 'websocket' | 'listener'

type Received<A extends MessagingAdapter> = NonNullable<ReturnType<A['parse']>>
// Adapters may omit unused send parameters, e.g. a socket that replies via its channel.
type ReplyFor<A extends MessagingAdapter> = Parameters<
  A['send']
>[1] extends undefined
  ? OutboundMessage
  : Parameters<A['send']>[1]

// Infer the contract from the adapter alone. Letting the function contribute
// to inference can widen the message until an incompatible handler fits.
type MessagingHandler<
  A extends MessagingAdapter,
  Services,
  Wire,
> = CorePikkuFunctionConfig<
  (
    services: Services,
    data: Received<A>,
    wire: Wire & { messaging: PikkuMessaging<ReplyFor<A>> }
  ) => Promise<ReplyFor<A> | void>,
  CorePikkuPermission<Received<A>, any, any>
>

/** The transport, adapter and handler for an inbound conversation. */
export type InboundMessagingWiring<
  Adapter extends MessagingAdapter = MessagingAdapter,
  Singleton = CoreSingletonServices,
  Services = SecretlessServices<Singleton>,
  Wire = PikkuWire,
> = Partial<
  Pick<CommonWireMeta, 'title' | 'summary' | 'description' | 'errors'>
> & {
  /** Unique across the project. It is how the registration is addressed in `pikku meta` and in logs. */
  name: string
  /** How the platform reaches us: a `webhook` it posts to, a `websocket` it holds open, or a `listener` we open outward. */
  type: MessagingTransportType
  /** Required for 'webhook' and 'websocket'; unused for 'listener'. */
  route?: string
  /** Which service this speaks to — slack, whatsapp, discord. It selects the adapter's dialect, not the transport. */
  platform?: string
  /** Translates between the platform's message format and pikku's. A factory is called with services, for an adapter that needs a token or a client. */
  adapter: Adapter | MessagingAdapterFactory<Adapter, Singleton>
  /** Use the same name for managed and direct outbound delivery. */
  provider?: OutboundAdapter
  /** The function to run per inbound message. It receives the normalised message, not the platform's raw payload. */
  func: MessagingHandler<NoInfer<Adapter>, Services, Wire>
  /** Wraps every inbound message: signature verification, tracing, rate limiting. */
  middleware?: CorePikkuMiddlewareGroup<any, any>
  /** Filters this registration in and out of a build — see the `tags` option on `pikku all`. It has no effect at runtime. */
  tags?: string[]
  /** Unset lets the handler's own `auth` govern; messaging handlers are sessionless by default. */
  auth?: boolean
}

/** Registers a provider for direct and managed delivery without an inbound route. */
export type OutboundMessagingWiring = {
  /** Unique name used in the provider catalog. */
  name: string
  /** Provider returned to the caller for typed direct sends. */
  adapter: OutboundAdapter
  /** Omit the transport for outbound delivery. */
  type?: never
  /** Only inbound registrations take a handler. */
  func?: never
}

/** Either an inbound conversation, optionally with a provider, or a standalone provider. */
export type MessagingWiring<
  Adapter extends MessagingAdapter = MessagingAdapter,
  Singleton = CoreSingletonServices,
  Services = SecretlessServices<Singleton>,
  Wire = PikkuWire,
> =
  | InboundMessagingWiring<Adapter, Singleton, Services, Wire>
  | OutboundMessagingWiring

/** Register a provider, a conversation, or both, preserving the direct sender type. */
export interface WireMessaging<Singleton = CoreSingletonServices> {
  <P extends OutboundAdapter>(
    config: OutboundMessagingWiring & { adapter: P }
  ): P
  <
    A extends MessagingAdapter,
    P extends OutboundAdapter | undefined = undefined,
    Services = SecretlessServices<Singleton>,
    Wire = PikkuWire,
  >(
    config: InboundMessagingWiring<A, Singleton, Services, Wire> & {
      provider?: P
    }
  ): P extends OutboundAdapter ? P : void
}

// A running app stores registrations from different adapters together.
// The concrete adapter and its handler have already been checked as a pair.
export type RegisteredMessagingWiring = Omit<InboundMessagingWiring, 'func'> & {
  func: CorePikkuFunctionConfig<any, any>
}

type InboundMessagingMeta = CommonWireMeta & {
  name: string
  type: MessagingTransportType
  route?: string
  platform?: string
  auth?: boolean
  messaging: true
}

/** Inspector-generated metadata for every messaging registration, keyed by name. */
export type MessagingMeta = Record<
  string,
  | InboundMessagingMeta
  | {
      name: string
      type: 'outbound'
      messaging: true
      pikkuFuncId?: never
      middleware?: never
      route?: never
    }
>
