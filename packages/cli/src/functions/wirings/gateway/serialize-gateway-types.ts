/**
 * Generates type definitions for messaging wirings
 */
export const serializeGatewayTypes = (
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

export type * from '@pikku/core/messaging'
export { createMessaging, createEmailProvider, createTextProvider, defineMessagingProvider, defineMessage, renderText, MessageRouter, createMessagingHost } from '@pikku/core/messaging'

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
    : `/** Registers outbound delivery, an inbound handler or both. */
export const wireMessaging = wireMessagingCore
`
}`
}
