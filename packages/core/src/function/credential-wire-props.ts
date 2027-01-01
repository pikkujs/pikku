import type { CredentialService } from '../services/credential-service.js'
import type { PikkuRawWire } from '../types/core.types.js'
import {
  createLazyCredentialWireProps,
  PikkuCredentialWireService,
} from '../services/credential-wire-service.js'
import { buildCredentialResolutions } from '../wirings/credential/credential-overrides.js'
import { pikkuState } from '../pikku-state.js'

/**
 * `getCredential` and friends for the user `wire` belongs to, resolved by the
 * credential types the app declares. Nothing is loaded until one is used.
 */
export const createUserCredentialWireProps = (
  credentialService: CredentialService | undefined,
  wire: PikkuRawWire
) =>
  createLazyCredentialWireProps(
    () =>
      new PikkuCredentialWireService(credentialService, wire, undefined, {
        resolutions: buildCredentialResolutions(
          pikkuState(null, 'package', 'credentialsMeta'),
          undefined
        ),
      })
  )
