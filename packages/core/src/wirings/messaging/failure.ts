/** Reasons a provider can give, or that its error shows. */
const providerReasons = [
  /** The provider did not accept the connection's credential. */
  'credential',
  /** The provider does not accept the recipient. */
  'recipient',
  /** The provider accepts no more messages for now. */
  'rate-limited',
  /** The provider refused the message. */
  'refused',
  /** The provider had a fault of its own. */
  'unavailable',
  /** The provider could not be reached, or did not answer in time. */
  'unreachable',
  /** The provider failed without saying why. */
  'unknown',
] as const

/** Why a provider did not send a message. */
export type ProviderFailureReason = (typeof providerReasons)[number]

/**
 * Why a message did not reach a recipient. Always one of these and never a
 * provider's own text, which may quote the address, the message or a key.
 */
export type MessageFailureReason =
  | ProviderFailureReason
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
  /** No result was recorded in time: the worker stopped, or the provider was too slow. */
  | 'interrupted'

/**
 * Thrown by a provider that is certain the message was **not** sent, by this
 * call or any retry inside it. The delivery is then `failed` and may be retried,
 * also where the provider cannot deduplicate. Any other error leaves such a
 * delivery `ambiguous`.
 */
export class MessageNotSentError extends Error {
  constructor(
    readonly reason: ProviderFailureReason,
    /** For whoever reads the error in code; the delivery keeps only the reason. */
    message = `Message not sent: ${reason}`,
    options?: { cause?: unknown }
  ) {
    super(message, options)
    this.name = 'MessageNotSentError'
  }
}

const codes: Record<string, ProviderFailureReason> = {
  EAUTH: 'credential',
  EENVELOPE: 'recipient',
  ECONNECTION: 'unreachable',
  ESOCKET: 'unreachable',
  ECONNREFUSED: 'unreachable',
  ENOTFOUND: 'unreachable',
  EAI_AGAIN: 'unreachable',
  ECONNRESET: 'unreachable',
  ETIMEDOUT: 'unreachable',
  EPIPE: 'unreachable',
  UND_ERR_CONNECT_TIMEOUT: 'unreachable',
  UND_ERR_HEADERS_TIMEOUT: 'unreachable',
  UND_ERR_SOCKET: 'unreachable',
  TimeoutError: 'unreachable',
  AbortError: 'unreachable',
}

function ofStatus(status: unknown): ProviderFailureReason | undefined {
  if (typeof status !== 'number') return
  if (status === 401) return 'credential'
  if (status === 408) return 'unreachable'
  if (status === 429) return 'rate-limited'
  if (status >= 400 && status < 500) return 'refused'
  if (status >= 500 && status < 600) return 'unavailable'
}

const ofCode = (code: unknown) =>
  typeof code === 'string' && Object.hasOwn(codes, code)
    ? codes[code]
    : undefined

/**
 * What a provider's error says about the delivery. Only the provider can know
 * that nothing was sent: a refused connection may follow an attempt that got
 * through, so an error that merely looks harmless never says so.
 */
export function deliveryFailure(error: unknown): {
  reason: ProviderFailureReason
  notSent: boolean
} {
  if (error instanceof MessageNotSentError)
    return {
      reason: providerReasons.includes(error.reason) ? error.reason : 'unknown',
      notSent: true,
    }
  // `fetch` puts the network error in `cause`.
  let at = error
  for (let depth = 0; at instanceof Error && depth < 5; depth++) {
    const { status, statusCode, code, response, $metadata } = at as {
      status?: unknown
      statusCode?: unknown
      code?: unknown
      response?: { status?: unknown }
      $metadata?: { httpStatusCode?: unknown }
    }
    const reason =
      ofStatus(status) ??
      ofStatus(statusCode) ??
      ofStatus(response?.status) ??
      ofStatus($metadata?.httpStatusCode) ??
      ofCode(code) ??
      ofCode(at.name)
    if (reason) return { reason, notSent: false }
    at = at.cause
  }
  return { reason: 'unknown', notSent: false }
}

/** Runs what comes before a send: when it fails, nothing was sent. */
export async function beforeSending<T>(
  reason: ProviderFailureReason,
  step: () => T | Promise<T>
): Promise<T> {
  try {
    return await step()
  } catch (error) {
    if (error instanceof MessageNotSentError) throw error
    throw new MessageNotSentError(
      reason,
      error instanceof Error ? error.message : undefined,
      { cause: error }
    )
  }
}
