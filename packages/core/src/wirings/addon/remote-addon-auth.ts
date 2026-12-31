import type { CoreServices, PikkuRawWire } from '../../types/core.types.js'
import { PikkuError, addError } from '../../errors/error-handler.js'
import {
  isSecretValue,
  type SecretValue,
} from '../../classification/secret-value.js'

/**
 * Where the bearer token for a remote addon call comes from: a per-user credential, a deployment
 * secret, or a resolver function. `credentialId` needs a wire with credential access.
 */
export type RemoteAddonAuthBinding =
  | { credentialId: string }
  | { secretId: string }
  | {
      /**
       * `null` says this call carries no credential, for a host whose surface
       * is public to anonymous callers. An empty or undefined token still
       * throws, so a resolver that lost its token does not go out anonymous.
       */
      resolve: (
        services: CoreServices,
        wire: PikkuRawWire
      ) =>
        | string
        | SecretValue<string>
        | null
        | Promise<string | SecretValue<string> | null>
    }

/**
 * Thrown (401) when a remote addon's token cannot be resolved: the binding needs credential
 * access the wire lacks, or it resolved to an empty value. The call is refused rather than sent
 * unauthenticated.
 */
export class RemoteAddonAuthError extends PikkuError {
  public readonly namespace: string
  constructor(namespace: string, detail: string) {
    super(`Remote addon '${namespace}' auth could not be resolved: ${detail}`)
    this.namespace = namespace
  }
}
addError(RemoteAddonAuthError, {
  status: 401,
  message: 'Remote addon authentication could not be resolved.',
})

/**
 * Returns `null` when no auth is bound or `resolve` answers `null`; any other
 * empty token throws.
 */
export async function resolveRemoteAddonToken(
  auth: RemoteAddonAuthBinding | undefined,
  services: CoreServices,
  wire: PikkuRawWire,
  namespace: string
): Promise<string | null> {
  if (!auth) {
    return null
  }

  let token: unknown
  if ('credentialId' in auth) {
    if (typeof wire.getCredential !== 'function') {
      throw new RemoteAddonAuthError(
        namespace,
        `credentialId '${auth.credentialId}' requires a wire with credential access`
      )
    }
    token = await wire.getCredential(auth.credentialId)
  } else if ('secretId' in auth) {
    token = await services.secrets.getSecret(auth.secretId)
  } else if (typeof auth.resolve === 'function') {
    token = await auth.resolve(services, wire)
    if (token === null) return null
  }

  // The wire is where a secret is meant to end up, so unwrap it here rather
  // than at each branch — `resolve` and `getCredential` may hand one back too.
  const resolved = isSecretValue(token) ? token.reveal() : token

  if (resolved === null || resolved === undefined || resolved === '') {
    throw new RemoteAddonAuthError(namespace, 'resolved token was empty')
  }

  if (typeof resolved === 'object') {
    throw new RemoteAddonAuthError(
      namespace,
      `the token must be text, not an object. Use \`resolve\` to pick it out of a credential with several fields`
    )
  }

  return String(resolved)
}
