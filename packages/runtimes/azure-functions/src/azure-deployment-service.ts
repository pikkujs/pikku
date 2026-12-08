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

import type { DeploymentService, DeploymentConfig } from '@pikku/core/services'
import type { JWTService } from '@pikku/core/services'
import type { SecretService } from '@pikku/core/services'
import { buildMeshHeaders, parseMeshResult } from '@pikku/core/mesh'

export class AzureDeploymentService implements DeploymentService {
  private bindings: Map<string, string>

  constructor(
    private jwt: JWTService | undefined,
    private secrets: SecretService,
    functionBindings: Record<string, string>
  ) {
    this.bindings = new Map(Object.entries(functionBindings))
  }

  async init(): Promise<void> {}
  async start(_config: DeploymentConfig): Promise<void> {}
  async stop(): Promise<void> {}

  async invoke(
    funcName: string,
    data: unknown,
    session?: unknown,
    traceparent?: string
  ): Promise<unknown> {
    const functionUrl = this.bindings.get(funcName)
    if (!functionUrl) {
      throw new Error(
        `No Azure Function binding for function '${funcName}'. ` +
          `Available bindings: ${[...this.bindings.keys()].join(', ')}`
      )
    }

    const headers = await buildMeshHeaders(
      this.jwt,
      this.secrets,
      funcName,
      session,
      traceparent
    )

    const url = `${functionUrl}/mesh/rpc/${encodeURIComponent(funcName)}`
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ data }),
    })

    if (!response.ok) {
      let errorBody: string
      try {
        errorBody = JSON.stringify(await response.json())
      } catch {
        errorBody = await response.text()
      }
      throw new Error(
        `Mesh RPC call to '${funcName}' failed: ${response.status} ${response.statusText}. ${errorBody}`
      )
    }

    return parseMeshResult(await response.text())
  }
}
