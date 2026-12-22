import type {
  MessagingAdapter,
  InboundMessage,
  OutboundMessage,
  WebhookVerificationResult,
} from '@pikku/core/messaging'
import type { PikkuHTTPRequest } from '@pikku/core/http'
import { UnauthorizedError } from '@pikku/core/errors'
import { WebClient, type ChatPostMessageArguments } from '@slack/web-api'
import { verifySlackSignature } from './slack-signature.js'

/** Slack conversation context available on every parsed message. */
export type SlackMessageMetadata = {
  teamId: string
  channelId: string
  threadTs: string
  messageTs: string
  eventType: 'message' | 'app_mention'
}

/** A message that can be answered in its original Slack thread. */
export interface SlackInboundMessage extends InboundMessage {
  metadata: SlackMessageMetadata
}

/** Slack accepts a text reply, Block Kit content or both. */
export type SlackOutboundMessage = OutboundMessage<{
  blocks: Extract<ChatPostMessageArguments, { blocks: unknown }>['blocks']
}>

/**
 * Slack event payload types
 */
interface SlackUrlVerification {
  type: 'url_verification'
  challenge: string
  token: string
}

interface SlackEventCallback {
  type: 'event_callback'
  team_id: string
  event: SlackEvent
  event_id: string
  event_time: number
}

interface SlackEvent {
  type: string
  user?: string
  text?: string
  channel?: string
  ts?: string
  thread_ts?: string
  bot_id?: string
  files?: SlackFile[]
  subtype?: string
}

interface SlackFile {
  id: string
  name: string
  mimetype: string
  url_private: string
}

/**
 * Resolves a bot token for a given Slack team/workspace.
 * Implement this to look up tokens from your database.
 */
export type TokenResolver = (teamId: string) => Promise<string | null>

export interface SlackMessagingAdapterOptions {
  /**
   * Resolve a bot token for a team ID.
   * Called on every incoming event to get the right token for that workspace.
   */
  tokenResolver: TokenResolver
  /** Slack signing secret for verifying request signatures */
  signingSecret: string
}

/**
 * Pikku MessagingAdapter implementation for Slack.
 *
 * Single adapter handles all workspaces — uses a tokenResolver
 * to look up the bot token per team_id from each event payload.
 *
 * Handles:
 * - Slack url_verification challenge (via verifyWebhook)
 * - Parsing Slack event_callback payloads into InboundMessage
 * - Sending responses via Slack Web API (chat.postMessage)
 * - Thread-aware messaging (replies in the same thread)
 * - File/attachment support
 */
export class SlackMessagingAdapter implements MessagingAdapter<
  SlackInboundMessage,
  SlackOutboundMessage
> {
  name = 'slack'

  private clientCache = new Map<string, WebClient>()

  constructor(private options: SlackMessagingAdapterOptions) {}

  /**
   * Get or create a WebClient for a specific team's bot token.
   */
  private async getClient(teamId: string): Promise<WebClient> {
    const cached = this.clientCache.get(teamId)
    if (cached) return cached

    const token = await this.options.tokenResolver(teamId)
    if (!token) {
      throw new Error(`No bot token found for team ${teamId}`)
    }

    const client = new WebClient(token)
    this.clientCache.set(teamId, client)
    return client
  }

  /** Invalidate the cached client for a team (e.g. after token rotation) */
  invalidateClient(teamId: string): void {
    this.clientCache.delete(teamId)
  }

  /**
   * Verify the request signature, then handle Slack's url_verification challenge.
   *
   * Every Slack webhook (including url_verification) is HMAC-signed with the
   * app's signing secret; any request that fails verification is rejected
   * with UnauthorizedError before it can reach parse/handler.
   */
  async verifyWebhook(
    data: unknown,
    request?: PikkuHTTPRequest
  ): Promise<WebhookVerificationResult> {
    await this.assertValidSignature(request)

    const payload = data as Record<string, unknown>
    if (payload?.type === 'url_verification') {
      return {
        verified: true,
        response: {
          challenge: (payload as unknown as SlackUrlVerification).challenge,
        },
      }
    }
    return { verified: false }
  }

  /**
   * Fail-closed signature check: no request access, missing headers, stale
   * timestamp, or HMAC mismatch all reject the request.
   */
  private async assertValidSignature(
    request?: PikkuHTTPRequest
  ): Promise<void> {
    if (!request) {
      throw new UnauthorizedError(
        'Slack signature cannot be verified without HTTP request access'
      )
    }
    const signature = request.header('x-slack-signature')
    const timestamp = request.header('x-slack-request-timestamp')
    if (!signature || !timestamp) {
      throw new UnauthorizedError('Missing Slack signature headers')
    }
    const rawBody = new TextDecoder().decode(await request.arrayBuffer())
    if (
      !(await verifySlackSignature(
        this.options.signingSecret,
        signature,
        timestamp,
        rawBody
      ))
    ) {
      throw new UnauthorizedError('Invalid Slack request signature')
    }
  }

  /**
   * Parse a Slack event_callback into a normalized InboundMessage.
   * Returns null for events we should ignore (bot messages, subtypes, etc.)
   */
  parse(data: unknown): SlackInboundMessage | null {
    const payload = data as Record<string, unknown>

    // Only handle event_callback
    if (payload?.type !== 'event_callback') {
      return null
    }

    const eventPayload = payload as unknown as SlackEventCallback
    const event = eventPayload.event

    // Only handle message events (and app_mention)
    if (!event || (event.type !== 'message' && event.type !== 'app_mention')) {
      return null
    }

    // Ignore bot messages to prevent loops
    if (event.bot_id || event.subtype === 'bot_message') {
      return null
    }

    // Ignore message subtypes (edits, deletes, etc.) except for thread_broadcast
    if (event.subtype && event.subtype !== 'thread_broadcast') {
      return null
    }

    if (
      typeof eventPayload.team_id !== 'string' ||
      !eventPayload.team_id ||
      typeof event.channel !== 'string' ||
      !event.channel ||
      typeof event.ts !== 'string' ||
      !event.ts ||
      typeof event.user !== 'string' ||
      !event.user ||
      typeof event.text !== 'string' ||
      !event.text
    ) {
      return null
    }

    const text = event.text

    // Parse attachments from Slack files
    const attachments = event.files?.map((file) => ({
      type: file.mimetype,
      url: file.url_private,
      mimeType: file.mimetype,
      filename: file.name,
    }))

    return {
      senderId: event.user,
      text,
      raw: data,
      attachments: attachments?.length ? attachments : undefined,
      metadata: {
        teamId: eventPayload.team_id,
        channelId: event.channel,
        threadTs:
          typeof event.thread_ts === 'string' && event.thread_ts
            ? event.thread_ts
            : event.ts,
        messageTs: event.ts,
        eventType: event.type,
      },
    }
  }

  /** Slack replies belong to a workspace, channel and thread, not just a user. */
  async send(
    _senderId: string,
    message: SlackOutboundMessage,
    inbound: SlackInboundMessage
  ): Promise<void> {
    const { teamId, channelId, threadTs } = inbound.metadata ?? {}
    if (
      typeof teamId !== 'string' ||
      typeof channelId !== 'string' ||
      typeof threadTs !== 'string'
    ) {
      throw new Error('Slack reply requires a workspace, channel and thread')
    }
    await this.createBoundSend(teamId, channelId, threadTs)(message)
  }

  /**
   * Create a send function bound to a specific team, channel, and thread.
   * This is the preferred way to send messages — used by the messaging handler.
   */
  createBoundSend(
    teamId: string,
    channelId: string,
    threadTs?: string
  ): (message: SlackOutboundMessage) => Promise<void> {
    return async (message: SlackOutboundMessage) => {
      const client = await this.getClient(teamId)
      const conversation = { channel: channelId, thread_ts: threadTs }
      if (message.richContent) {
        await client.chat.postMessage({
          ...conversation,
          text: message.text,
          blocks: message.richContent.blocks,
        })
      } else if (message.text) {
        await client.chat.postMessage({ ...conversation, text: message.text })
      } else {
        throw new Error('Slack replies require text or blocks')
      }
    }
  }

  async init(_onMessage: (data: unknown) => Promise<void>): Promise<void> {
    // No-op for webhook mode — Slack POSTs to us
  }

  async close(): Promise<void> {
    this.clientCache.clear()
  }

  /** Get a WebClient for a specific team (for advanced use) */
  async getClientForTeam(teamId: string): Promise<WebClient> {
    return this.getClient(teamId)
  }
}
