/**
 * `pikku dev` and `pikku serve` construct the local content service themselves,
 * so they must supply the key its signed asset URLs are signed and verified
 * with — a project is not required to wire a JWTService just to serve uploads
 * in development.
 *
 * The key is random and per-process: URLs signed by one dev server mean
 * nothing to the next. That is the right lifetime for a development secret,
 * and it lets the runtime reject any signature it cannot verify instead of
 * waving through requests when no key is configured.
 */

import { randomBytes } from 'node:crypto'
import type { JWTService } from '@pikku/core/services'
import { createContentSigningJWT } from '@pikku/core/services/local-content'

export const createEphemeralContentSigningJWT = (): JWTService =>
  createContentSigningJWT(randomBytes(32).toString('base64url'))
