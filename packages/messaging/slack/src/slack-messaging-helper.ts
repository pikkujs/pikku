import type {
  SlackInboundMessage,
  SlackMessageMetadata,
  SlackMessagingAdapter,
  SlackOutboundMessage,
} from './slack-messaging-adapter.js'

/**
 * Helper for working with Slack messages inside handler functions.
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
  private sendFn: (message: SlackOutboundMessage) => Promise<void>

  constructor(message: SlackInboundMessage, adapter: SlackMessagingAdapter) {
    this.metadata = message.metadata
    this.sendFn = adapter.createBoundSend(
      this.metadata.teamId,
      this.metadata.channelId,
      this.metadata.threadTs
    )
  }

  /**
   * Send a message to the same channel and thread.
   */
  async send(message: SlackOutboundMessage): Promise<void> {
    await this.sendFn(message)
  }

  /**
   * Send a text reply. Convenience wrapper around send().
   */
  async sendText(text: string): Promise<void> {
    await this.send({ text })
  }

  /**
   * Create a reply with text.
   * Use as a return value from the handler func for auto-send.
   */
  reply(text: string): SlackOutboundMessage {
    return { text }
  }

  /**
   * Create a reply with Slack Blocks.
   */
  replyBlocks(
    blocks: NonNullable<SlackOutboundMessage['richContent']>['blocks']
  ): SlackOutboundMessage {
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
