/**
 * Slack messaging adapter for Pikku.
 *
 * Provides a `MessagingAdapter` implementation that bridges Slack Events API
 * with Pikku's messaging system, plus helpers for OAuth, slash commands,
 * and message formatting.
 *
 * @module @pikku/messaging-slack
 */
export {
  SlackMessagingAdapter,
  type SlackInboundMessage,
  type SlackOutboundMessage,
  type SlackMessageMetadata,
} from './slack-messaging-adapter.js'
export { SlackMessagingHelper } from './slack-messaging-helper.js'
export {
  parseSlashCommand,
  respondToSlashCommand,
  type ParsedSlashCommand,
  type SlackCommandResponse,
} from './slack-commands.js'
export {
  exchangeSlackOAuthCode,
  buildSlackInstallUrl,
  RECOMMENDED_BOT_SCOPES,
  type SlackOAuthResult,
} from './slack-oauth.js'
export { verifySlackSignature } from './slack-signature.js'
