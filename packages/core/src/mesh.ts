import { pikkuState } from './pikku-state.js'
import type { JWTService } from './services/jwt-service.js'
import type { SecretService } from './services/secret-service.js'
import {
  assertStrongKeyMaterial,
  encryptWithKeyMaterial,
  MESH_SESSION_INFO,
} from './crypto-utils.js'

/**
 * An unset secret means mesh auth is not configured, so the call goes out
 * unauthenticated. A secrets backend that fails is a different thing: sending
 * the call anyway would only earn a 401 from the peer with no hint why.
 */
const readMeshSecret = async (
  secrets: SecretService | undefined
): Promise<string | undefined> => {
  if (!secrets) {
    return undefined
  }
  try {
    if (!(await secrets.hasSecret('PIKKU_MESH_SECRET'))) {
      return undefined
    }
    return (await secrets.getSecret('PIKKU_MESH_SECRET')).reveal()
  } catch (cause) {
    throw new Error(
      'Could not read PIKKU_MESH_SECRET from the secrets service; refusing to send an unauthenticated mesh call',
      { cause }
    )
  }
}

/**
 * What a mesh call answered with. A function that returns nothing sends no
 * body, which is a result and not a broken response.
 */
export const parseMeshResult = (body: string | undefined): unknown =>
  body ? JSON.parse(body) : undefined

/**
 * Authorization headers carrying a JWT-signed session and `traceparent` for
 * `pikkuMeshAuthMiddleware` on the receiving end. Used by every deployment
 * service regardless of transport (HTTP, Lambda Invoke, service bindings).
 *
 * A `jwt` or `secrets` the deployment service was not given is taken from the
 * app's singleton services at the time of the call: a deploy entry builds its
 * deployment service before the app has built either.
 */
export async function buildMeshHeaders(
  jwt: JWTService | undefined,
  secrets: SecretService | undefined,
  funcName: string,
  session?: unknown,
  traceparent?: string
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(traceparent && { traceparent }),
  }

  const app = pikkuState(null, 'package', 'singletonServices')
  const signer = jwt ?? app?.jwt
  const secret = await readMeshSecret(secrets ?? app?.secrets)

  if (secret && signer) {
    assertStrongKeyMaterial('PIKKU_MESH_SECRET', secret)
    const sessionEnc = session
      ? await encryptWithKeyMaterial(
          'PIKKU_MESH_SECRET',
          secret,
          MESH_SESSION_INFO,
          {
            session,
          }
        )
      : undefined
    const token = await signer.encode(
      { value: 5, unit: 'minute' },
      {
        aud: 'pikku-mesh',
        fn: funcName,
        iat: Math.floor(Date.now() / 1000),
        session: sessionEnc,
      }
    )
    headers.authorization = `Bearer ${token}`
  }

  return headers
}
