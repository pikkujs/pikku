/**
 * Azure Functions deployment service — routes mesh() calls via HTTP.
 *
 * When a gateway (agent, MCP, channel, workflow orchestrator) calls
 * mesh('funcName'), this service dispatches to the function's
 * Azure Function via HTTP. Uses the function's URL endpoint.
 *
 * Session propagation uses the existing pikkuMeshAuthMiddleware:
 * JWT signed with PIKKU_MESH_SECRET, session encrypted in payload.
 */

import type { DeploymentConfig } from '@pikku/core/services'
import type { JWTService } from '@pikku/core/services'
import type { SecretService } from '@pikku/core/services'
import {
  MeshDeploymentService,
  type MeshRequest,
  type MeshResponse,
} from '@pikku/core/mesh'

export class AzureDeploymentService extends MeshDeploymentService {
  private bindings: Map<string, string>

  constructor(
    jwt: JWTService | undefined,
    secrets: SecretService,
    functionBindings: Record<string, string>
  ) {
    super(jwt, secrets)
    this.bindings = new Map(Object.entries(functionBindings))
  }

  async init(): Promise<void> {}
  async start(_config: DeploymentConfig): Promise<void> {}
  async stop(): Promise<void> {}

  protected async send(
    funcName: string,
    { path, headers, body }: MeshRequest
  ): Promise<MeshResponse> {
    const functionUrl = this.bindings.get(funcName)
    if (!functionUrl) {
      throw new Error(
        `No Azure Function binding for function '${funcName}'. ` +
          `Available bindings: ${[...this.bindings.keys()].join(', ')}`
      )
    }

    const response = await fetch(`${functionUrl}${path}`, {
      method: 'POST',
      headers,
      body,
    })
    return { status: response.status, body: await response.text() }
  }
}
