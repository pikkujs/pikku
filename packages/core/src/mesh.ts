import { pikkuState } from './pikku-state.js'
import type {
  DeploymentConfig,
  DeploymentService,
} from './services/deployment-service.js'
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
 * Authorization headers carrying a JWT-signed session and `traceparent` for
 * `pikkuMeshAuthMiddleware` on the receiving end. Used by every deployment
 * service regardless of transport (HTTP, Lambda Invoke, service bindings).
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

  const secret = await readMeshSecret(secrets)

  if (secret && jwt) {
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
    const token = await jwt.encode(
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

export type MeshRequest = {
  /** `/mesh/rpc/<function>`, to be put after whatever address reaches the unit */
  path: string
  headers: Record<string, string>
  body: string
}

export type MeshResponse = {
  status: number
  body?: string
}

/**
 * A deployment service that reaches other units over `/mesh/rpc`. It signs the
 * call and reads the answer; a platform only says how the request travels.
 */
export abstract class MeshDeploymentService implements DeploymentService {
  constructor(
    private jwt?: JWTService,
    private secrets?: SecretService
  ) {}

  abstract init(): Promise<void>
  abstract start(config: DeploymentConfig): Promise<void>
  abstract stop(): Promise<void>

  protected abstract send(
    funcName: string,
    request: MeshRequest
  ): Promise<MeshResponse>

  async invoke(
    funcName: string,
    data: unknown,
    session?: unknown,
    traceparent?: string
  ): Promise<unknown> {
    // A deploy entry builds its deployment service before the app has built
    // `jwt` and `secrets`, so what was not given is looked up per call
    const app = pikkuState(null, 'package', 'singletonServices')
    const headers = await buildMeshHeaders(
      this.jwt ?? app?.jwt,
      this.secrets ?? app?.secrets,
      funcName,
      session,
      traceparent
    )

    const { status, body } = await this.send(funcName, {
      path: `/mesh/rpc/${encodeURIComponent(funcName)}`,
      headers,
      body: JSON.stringify({ data }),
    })

    if (status < 200 || status >= 300) {
      throw new Error(
        `Mesh RPC call to '${funcName}' failed: ${status} ${body ?? ''}`
      )
    }

    // A function that returns nothing sends no body
    if (!body) {
      return undefined
    }
    try {
      return JSON.parse(body)
    } catch (cause) {
      throw new Error(
        `Mesh RPC call to '${funcName}' returned non-JSON response: ${body}`,
        { cause }
      )
    }
  }
}
