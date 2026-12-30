/**
 * Why a message did not reach a recipient. Always one of these and never a
 * provider's own text, which may quote the address, the message or a key.
 */
export type MessageFailureReason =
  /** The destination or its connection was changed or removed after the send. */
  | 'destination-changed'
  /** No route sends this message to the destination any more. */
  | 'route-removed'
  /** The application no longer declares the message. */
  | 'message-removed'
  /** The provider is no longer installed, or works differently now. */
  | 'provider-changed'
  /** The sender may not send this message there. */
  | 'not-allowed'
  /** The provider did not accept the connection's credential. */
  | 'credential'
  /** The provider does not accept the recipient. */
  | 'recipient'
  /** The provider accepts no more messages for now. */
  | 'rate-limited'
  /** The provider refused the message. */
  | 'refused'
  /** The provider had a fault of its own. */
  | 'unavailable'
  /** The provider could not be reached, or did not answer in time. */
  | 'unreachable'
  /** The worker stopped before the provider answered. */
  | 'interrupted'
  /** The provider failed without saying why. */
  | 'unknown'

/**
 * Thrown by a provider that knows the message was **not** sent. The delivery is
 * then `failed` and may be retried, also where the provider cannot deduplicate.
 * Any other error leaves such a delivery `ambiguous`.
 */
export class MessageNotSentError extends Error {
  constructor(
    readonly reason: MessageFailureReason,
    /** For whoever reads the error in code; the delivery keeps only the reason. */
    message = `Message not sent: ${reason}`,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = 'MessageNotSentError'
  }
}

/** The connection was never made, so nothing was sent. */
const notConnected = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'])
const noAnswer = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
  'TimeoutError',
  'AbortError',
])

function ofStatus(status: number): MessageFailureReason | undefined {
  if (status === 401 || status === 403) return 'credential'
  if (status === 408) return 'unreachable'
  if (status === 429) return 'rate-limited'
  if (status >= 400 && status < 500) return 'refused'
  if (status >= 500 && status < 600) return 'unavailable'
}

/** What a provider's error says about the delivery, and whether it is certain that nothing was sent. */
export function deliveryFailure(error: unknown): {
  reason: MessageFailureReason
  notSent: boolean
} {
  // `fetch` puts the network error in `cause`.
  for (let at = error, depth = 0; at instanceof Error && depth < 5; depth++) {
    if (at instanceof MessageNotSentError)
      return { reason: at.reason, notSent: true }
    const { status, statusCode, code, $metadata } = at as {
      status?: unknown
      statusCode?: unknown
      code?: unknown
      $metadata?: { httpStatusCode?: unknown }
    }
    const http = [status, statusCode, $metadata?.httpStatusCode].find(
      (value) => typeof value === 'number'
    )
    const reason = http === undefined ? undefined : ofStatus(http as number)
    if (reason) return { reason, notSent: false }
    if (typeof code === 'string' && notConnected.has(code))
      return { reason: 'unreachable', notSent: true }
    if (
      (typeof code === 'string' && noAnswer.has(code)) ||
      noAnswer.has(at.name)
    )
      return { reason: 'unreachable', notSent: false }
    at = at.cause
  }
  return { reason: 'unknown', notSent: false }
}
