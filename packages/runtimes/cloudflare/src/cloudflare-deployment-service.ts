/**
 * Cloudflare deployment service — routes mesh() calls through service bindings.
 *
 * When a gateway (agent, MCP, channel, workflow orchestrator) calls
 * mesh('funcName'), this service dispatches to the function's worker
 * via env.FUNC_WORKER.fetch(). Free, ~0ms, internal.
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

export type CloudflareEnv = Record<string, unknown>

interface ServiceBinding {
  fetch: (request: Request) => Promise<Response>
}

export class CloudflareDeploymentService extends MeshDeploymentService {
  private bindings: Map<string, string>

  constructor(
    private env: CloudflareEnv,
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
    const bindingName = this.bindings.get(funcName)
    if (!bindingName) {
      throw new Error(
        `No service binding for function '${funcName}'. ` +
          `Available bindings: ${[...this.bindings.keys()].join(', ')}`
      )
    }

    const binding = this.env[bindingName] as ServiceBinding | undefined
    if (!binding?.fetch) {
      throw new Error(
        `Service binding '${bindingName}' not found in env for function '${funcName}'`
      )
    }

    const response = await binding.fetch(
      new Request(`http://internal${path}`, { method: 'POST', headers, body })
    )
    return { status: response.status, body: await response.text() }
  }
}
