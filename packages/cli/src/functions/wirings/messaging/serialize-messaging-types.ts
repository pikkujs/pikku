/**
 * Generates type definitions for messaging wirings
 */
export const serializeMessagingTypes = (
  singletonServicesTypeImport: string,
  singletonServicesTypeName: string,
  { addon = false }: { addon?: boolean } = {}
) => {
  return `/**
 * Messaging type definitions for tree-shaking optimization
 */

${addon ? '' : `import { wireMessaging as wireMessagingCore } from '@pikku/core/messaging'\n`}import type { MessagingAdapter } from '@pikku/core/messaging'
${singletonServicesTypeImport}

${singletonServicesTypeName !== 'SingletonServices' ? `type SingletonServices = ${singletonServicesTypeName}` : ''}

export type {
  MessagingAdapter, MessagingAdapterFactory, InboundMessage, OutboundMessage,
  MessagingAttachment, MessagingTransportType, WebhookVerificationResult,
  MessagingWiring, InboundMessagingWiring, OutboundMessagingWiring, PikkuMessaging,
  OutboundAdapter, RegisteredProvider, DeliveryContext, MessageDefinition, MessageContent,
} from '@pikku/core/messaging'

/**
 * Builds a {@link MessagingAdapter} from your application's services.
 * The core factory type is handed \`CoreSingletonServices\`; this one receives
 * the services your project actually registered.
 */
export type PikkuMessagingAdapterFactory = (
  services: SingletonServices
) => MessagingAdapter | Promise<MessagingAdapter>

${
  addon
    ? ''
    : `/**
 * Registers outbound delivery, an inbound handler or both.
 * @example snippet: messagingWebsocket
 */
export const wireMessaging = wireMessagingCore
`
}`
}
