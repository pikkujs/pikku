/**
 * Independent copies of the few core internals the suites and the recording
 * tracer measure against. They are the oracle: a suite that imported core's own
 * limit or signer would agree with core by construction. `test/oracles.test.ts`
 * fails when a copy drifts from what core's real tracer, queue service and
 * workflow engine do.
 */
import {
  encodeBase64UrlText,
  signWithKeyMaterial,
} from '@pikku/core/crypto-utils'
import type { SpanAttributeValue } from '@pikku/core/trace'

export const SPAN_LIMITS = {
  attributes: 64,
  keyLength: 128,
  stringLength: 1024,
  events: 32,
  statusMessageLength: 256,
} as const

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value

/** Sets `key` within {@link SPAN_LIMITS}; false when it was dropped. */
export const setBoundedAttribute = (
  attributes: Record<string, SpanAttributeValue>,
  key: string,
  value: SpanAttributeValue
): boolean => {
  if (key.length > SPAN_LIMITS.keyLength) return false
  if (
    !Object.prototype.hasOwnProperty.call(attributes, key) &&
    Object.keys(attributes).length >= SPAN_LIMITS.attributes
  ) {
    return false
  }
  attributes[key] =
    typeof value === 'string'
      ? truncate(value, SPAN_LIMITS.stringLength)
      : value
  return true
}

/** An error as it may leave the runtime on a span: class name and message, never a stack. */
export const redactSpanError = (
  error: unknown
): { type: string; text: string; message: string } => {
  const read = <T>(fn: () => T, fallback: T): T => {
    try {
      return fn()
    } catch {
      return fallback
    }
  }
  const type = truncate(
    read(
      () =>
        error instanceof Error
          ? error.name || 'Error'
          : error === null
            ? 'null'
            : typeof error,
      'Error'
    ),
    SPAN_LIMITS.keyLength
  )
  const text = truncate(
    read(
      () => (error instanceof Error ? error.message : String(error)),
      '[unprintable error]'
    ),
    SPAN_LIMITS.statusMessageLength
  )
  return {
    type,
    text,
    message: truncate(
      text ? `${type}: ${text}` : type,
      SPAN_LIMITS.statusMessageLength
    ),
  }
}

/** Unix epoch nanoseconds now, as the exact bigint a store wants. */
export const nowUnixNano = (): bigint =>
  BigInt(Math.round((performance.timeOrigin + performance.now()) * 1e3)) * 1000n

/** `JSON.stringify` with object keys sorted, so property order cannot change the output. */
export const stableStringify = (value: unknown): string | undefined =>
  serialize(value, '')

const serialize = (value: unknown, key: string): string | undefined => {
  if (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { toJSON?: unknown }).toJSON === 'function'
  ) {
    value = (value as { toJSON: (key: string) => unknown }).toJSON(key)
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item, i) => serialize(item, String(i)) ?? 'null').join(',')}]`
  }
  const record = value as Record<string, unknown>
  const entries: string[] = []
  for (const k of Object.keys(record).sort()) {
    const serialized = serialize(record[k], k)
    if (serialized !== undefined) {
      entries.push(`${JSON.stringify(k)}:${serialized}`)
    }
  }
  return `{${entries.join(',')}}`
}

export const QUEUE_IDENTITY_SECRET_NAME = 'PIKKU_QUEUE_IDENTITY_SECRET'

const QUEUE_IDENTITY_INFO = 'pikku:queue-identity'
const QUEUE_IDENTITY_CLAIM_VERSION = 'pq1'

interface QueueIdentityBinding {
  queueName: string
  jobId?: string
  data: unknown
}

const canonicalizePayload = (data: unknown): string =>
  stableStringify(JSON.parse(JSON.stringify(data ?? null))) ?? 'null'

/** The token a producer attaches to a job: claim, then an HMAC over the claim and the canonical payload. */
export const signQueueIdentity = async (
  secret: string,
  pikkuUserId: string,
  binding: QueueIdentityBinding
): Promise<string> => {
  const claim = {
    u: pikkuUserId,
    q: binding.queueName,
    ...(binding.jobId ? { j: binding.jobId } : {}),
  }
  const encodedClaim = encodeBase64UrlText(JSON.stringify(claim))
  const signature = await signWithKeyMaterial(
    QUEUE_IDENTITY_SECRET_NAME,
    secret,
    QUEUE_IDENTITY_INFO,
    `${QUEUE_IDENTITY_CLAIM_VERSION}.${encodedClaim}.${canonicalizePayload(binding.data)}`
  )
  return `${QUEUE_IDENTITY_CLAIM_VERSION}.${encodedClaim}.${signature}`
}
