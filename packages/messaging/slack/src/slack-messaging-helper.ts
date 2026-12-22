import type { InboundMessage, OutboundMessage } from '@pikku/core/messaging'
import type { SlackMessagingAdapter } from './slack-messaging-adapter.js'

/**
 * Metadata stored on parsed Slack messages.
 */
export interface SlackMessageMetadata {
  teamId: string
  channelId: string
  threadTs: string
  messageTs: string
  eventType: string
}

/**
 * Helper for working with Slack messaging messages inside handler functions.
 *
 * Usage in a messaging handler:
 * ```ts
 * const handler = {
 *   func: async (services, data, wire) => {
 *     const slack = new SlackMessagingHelper(data, adapter)
 *     await slack.sendText('Thinking...')
 *     return slack.reply('Here is the answer!')
 *   }
 * }
 * ```
 */
export class SlackMessagingHelper {
  readonly metadata: SlackMessageMetadata
  private sendFn: (message: OutboundMessage) => Promise<void>

  constructor(message: InboundMessage, adapter: SlackMessagingAdapter) {
    this.metadata = message.metadata as unknown as SlackMessageMetadata
    this.sendFn = adapter.createBoundSend(
      this.metadata.teamId,
      this.metadata.channelId,
      this.metadata.threadTs
    )
  }

  /**
   * Send a message to the same channel and thread.
   */
  async send(message: OutboundMessage): Promise<void> {
    await this.sendFn(message)
  }

  /**
   * Send a text reply. Convenience wrapper around send().
   */
  async sendText(text: string): Promise<void> {
    await this.send({ text })
  }

  /**
   * Create a OutboundMessage with text.
   * Use as a return value from the handler func for auto-send.
   */
  reply(text: string): OutboundMessage {
    return { text }
  }

  /**
   * Create a OutboundMessage with Slack Blocks.
   */
  replyBlocks(blocks: unknown[]): OutboundMessage {
    return { richContent: { blocks } }
  }

  /** The Slack channel ID */
  get channelId(): string {
    return this.metadata.channelId
  }

  /** The thread timestamp (for replying in-thread) */
  get threadTs(): string {
    return this.metadata.threadTs
  }

  /** The Slack team/workspace ID */
  get teamId(): string {
    return this.metadata.teamId
  }
}
