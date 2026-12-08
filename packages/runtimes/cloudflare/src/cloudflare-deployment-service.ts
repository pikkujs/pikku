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

import type { DeploymentService, DeploymentConfig } from '@pikku/core/services'
import type { JWTService } from '@pikku/core/services'
import type { SecretService } from '@pikku/core/services'
import { buildMeshHeaders, parseMeshResult } from '@pikku/core/mesh'

export type CloudflareEnv = Record<string, unknown>

interface ServiceBinding {
  fetch: (request: Request) => Promise<Response>
}

export class CloudflareDeploymentService implements DeploymentService {
  private bindings: Map<string, string>

  constructor(
    private env: CloudflareEnv,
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

    const headers = await buildMeshHeaders(
      this.jwt,
      this.secrets,
      funcName,
      session,
      traceparent
    )

    const request = new Request(
      `http://internal/mesh/rpc/${encodeURIComponent(funcName)}`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ data }),
      }
    )

    const response = await binding.fetch(request)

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

    const text = await response.text()
    try {
      return parseMeshResult(text)
    } catch {
      throw new Error(
        `Mesh RPC call to '${funcName}' returned non-JSON response: ${text}`
      )
    }
  }
}
