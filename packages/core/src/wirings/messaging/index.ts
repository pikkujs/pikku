export { wireMessaging } from './messaging-runner.js'
export type {
  MessagingAttachment,
  MessagingAdapter,
  MessagingAdapterFactory,
  InboundMessage,
  OutboundMessage,
  MessagingMeta,
  MessagingTransportType,
  InboundMessagingWiring,
  OutboundMessagingWiring,
  MessagingWiring,
  WireMessaging,
  PikkuMessaging,
  WebhookVerificationResult,
} from './messaging.types.js'
export { defineMessage, renderText } from './message.js'
export type {
  MessageDefinition,
  MessageContent,
  MessageOptions,
  MessageReceipt,
  MessageSender,
} from './message.js'
export {
  defineMessagingProvider,
  createEmailProvider,
  createTextProvider,
} from './provider.js'
export type {
  DeliveryContext,
  MessagingProvider,
  EmailContent,
  TextConnector,
} from './provider.js'
export { createMessaging } from './registry.js'
export type {
  MessagingRegistry,
  MessageCatalog,
  RegisteredProvider,
  OutboundAdapter,
  EnqueueMessage,
} from './registry.js'
export { MessageRouter } from './router.js'
export { MessageNotSentError } from './failure.js'
export type { MessageFailureReason, ProviderFailureReason } from './failure.js'
export type * from './router.js'
export { createMessagingHost } from './host.js'
export type {
  MessagingHost,
  MessagingSession,
  MessageRequest,
  MessageDelivery,
} from './host.js'
