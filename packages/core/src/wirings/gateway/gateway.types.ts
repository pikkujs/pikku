import type {
  CommonWireMeta,
  CoreSingletonServices,
} from '../../types/core.types.js'
import type {
  CorePikkuMiddleware,
  CorePikkuMiddlewareGroup,
} from '../../middleware/middleware.types.js'
import type { CorePikkuFunctionConfig } from '../../function/functions.types.js'
import type { OutboundAdapter } from '../../messaging/registry.js'
import type { PikkuHTTPRequest } from '../http/http.types.js'

export interface GatewayAttachment {
  type: string
  url?: string
  data?: ArrayBuffer | Uint8Array
  mimeType?: string
  filename?: string
}

/**
 * One message arriving from a gateway, normalised: who sent it, in which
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
  attachments?: GatewayAttachment[]
  /** Anything else the adapter wants to carry through to the wiring. */
  metadata?: Record<string, unknown>
}

/**
 * One message to send back through a gateway — plain text, or the provider's
 * own rich content.
 */
export interface OutboundMessage {
  /** The reply as plain text. Every provider can render this. */
  text?: string
  /** The provider's own rich payload, e.g. Slack blocks. Passed through as-is. */
  richContent?: Record<string, unknown>
  /** Files and media to send alongside. */
  attachments?: GatewayAttachment[]
}

/**
 * What a gateway's `verifyWebhook` returns — verified, with the response the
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
 * What a gateway integration implements: parse an incoming event into a
 * message, send one back, and open and close the connection.
 */
export interface MessagingAdapter {
  /** Identifies the gateway in wirings and logs, e.g. `'slack'`. */
  name: string
  /** Return null to ignore the event, e.g. a delivery receipt. */
  parse(data: unknown): InboundMessage | null
  /** The original message carries conversation context, such as a channel or thread. */
  send(
    senderId: string,
    message: OutboundMessage,
    inbound: InboundMessage
  ): Promise<void>
  /** Called by GatewayService.start(); must call onMessage per incoming event. */
  init(onMessage: (data: unknown) => Promise<void>): Promise<void>
  /** Called by GatewayService.stop(); release the connection init() opened. */
  close(): Promise<void>
  /** Receives the GET query params, or the POST body when called from the POST handler. */
  verifyWebhook?(
    data: unknown,
    request?: PikkuHTTPRequest
  ): WebhookVerificationResult | Promise<WebhookVerificationResult>
}

/** Builds a gateway adapter from the singleton services, for an adapter that needs a token or client. Called once per gateway. */
export type MessagingAdapterFactory = (
  services: CoreSingletonServices
) => MessagingAdapter | Promise<MessagingAdapter>

export interface PikkuMessaging {
  name: string
  senderId: string
  platform: string
  reply(msg: OutboundMessage): Promise<void>
}

/** 'webhook' the platform POSTs to us, 'websocket' the client connects to us, 'listener' no route at all. */
export type MessagingTransportType = 'webhook' | 'websocket' | 'listener'

/** The configuration `wireMessaging` takes: transport, route, adapter, handler and middleware. */
export type InboundMessagingWiring<
  PikkuFunctionConfig = CorePikkuFunctionConfig<any, any>,
  PikkuMiddleware extends CorePikkuMiddleware = CorePikkuMiddleware,
> = Partial<
  Pick<CommonWireMeta, 'title' | 'summary' | 'description' | 'errors'>
> & {
  /** Unique across the project. It is how the gateway is addressed in `pikku meta` and in logs. */
  name: string
  /** How the platform reaches us: a `webhook` it posts to, a `websocket` it holds open, or a `listener` we open outward. */
  type: MessagingTransportType
  /** Required for 'webhook' and 'websocket'; unused for 'listener'. */
  route?: string
  /** Which service this speaks to — slack, whatsapp, discord. It selects the adapter's dialect, not the transport. */
  platform?: string
  /** Translates between the platform's message format and pikku's. A factory is called with services, for an adapter that needs a token or a client. */
  adapter: MessagingAdapter | MessagingAdapterFactory
  /** Use the same name for managed and direct outbound delivery. */
  provider?: OutboundAdapter
  /** The function to run per inbound message. It receives the normalised message, not the platform's raw payload. */
  func: PikkuFunctionConfig
  /** Wraps every inbound message: signature verification, tracing, rate limiting. */
  middleware?: CorePikkuMiddlewareGroup<any, any>
  /** Filters this gateway in and out of a build — see the `tags` option on `pikku all`. It has no effect at runtime. */
  tags?: string[]
  /** Unset lets the handler's own `auth` govern; gateway handlers are sessionless by default. */
  auth?: boolean
}

export type OutboundMessagingWiring = {
  name: string
  adapter: OutboundAdapter
  type?: never
  func?: never
}

export type MessagingWiring = InboundMessagingWiring | OutboundMessagingWiring

type InboundMessagingMeta = CommonWireMeta & {
  name: string
  type: MessagingTransportType
  route?: string
  platform?: string
  auth?: boolean
  gateway: true
}

/** Inspector-generated metadata for every wired gateway, keyed by name. */
export type MessagingMeta = Record<
  string,
  | InboundMessagingMeta
  | {
      name: string
      type: 'outbound'
      gateway: true
      pikkuFuncId?: never
      middleware?: never
      route?: never
    }
>
