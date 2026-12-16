import { createHmac, timingSafeEqual } from 'node:crypto'

import { assertStrongKeyMaterial } from '../crypto-utils.js'
import {
  getRelativeTimeOffsetFromNow,
  type RelativeTimeInput,
} from '../time-utils.js'
import type { JWTService } from './jwt-service.js'

type Envelope = { exp: number; payload: unknown }

/**
 * Signs and verifies local content URLs with a dedicated HMAC key. Use the same
 * instance for LocalContent and the HTTP handler. Keep this key separate from
 * session signing keys and stable across replicas and release swaps.
 *
 * @example snippet: localContentSigning
 */
export const createContentSigningJWT = (key: string): JWTService => {
  assertStrongKeyMaterial(
    'PIKKU_CONTENT_SIGNING_KEY',
    typeof key === 'string' ? key.trim() : ''
  )
  const sign = (body: string) =>
    createHmac('sha256', key).update(body).digest('base64url')

  return {
    encode: async <T>(expiresIn: RelativeTimeInput, payload: T) => {
      const envelope: Envelope = {
        exp: getRelativeTimeOffsetFromNow(expiresIn).getTime(),
        payload,
      }
      const body = Buffer.from(JSON.stringify(envelope), 'utf8').toString(
        'base64url'
      )
      return `${body}.${sign(body)}`
    },
    decode: async <T>(hash: string, invalidHashError?: Error) => {
      const invalid = invalidHashError ?? new Error('Invalid content signature')
      const [body, signature, extra] = hash.split('.', 3)
      if (!body || !signature || extra !== undefined) {
        throw invalid
      }

      const expected = Buffer.from(sign(body), 'utf8')
      const actual = Buffer.from(signature, 'utf8')
      if (
        expected.length !== actual.length ||
        !timingSafeEqual(expected, actual)
      ) {
        throw invalid
      }

      let envelope: Envelope
      try {
        envelope = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
      } catch {
        throw invalid
      }

      if (!Number.isFinite(envelope?.exp) || Date.now() >= envelope.exp) {
        throw invalid
      }

      return envelope.payload as T
    },
  }
}
