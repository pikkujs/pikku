/**
 * Lambda deployment service — routes mesh() calls via Lambda Invoke.
 *
 * When a gateway (agent, MCP, channel, workflow orchestrator) calls
 * mesh('funcName'), this service dispatches to the function's Lambda
 * via the AWS SDK InvokeCommand. Equivalent to Cloudflare's service bindings.
 *
 * Session propagation uses the existing pikkuMeshAuthMiddleware:
 * JWT signed with PIKKU_MESH_SECRET, session encrypted in payload.
 */

import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda'
import type { DeploymentService, DeploymentConfig } from '@pikku/core/services'
import type { JWTService } from '@pikku/core/services'
import type { SecretService } from '@pikku/core/services'
import { buildMeshHeaders, parseMeshResult } from '@pikku/core/mesh'

export class LambdaDeploymentService implements DeploymentService {
  private client: LambdaClient
  private bindings: Map<string, string>

  constructor(
    private jwt: JWTService | undefined,
    private secrets: SecretService,
    functionBindings: Record<string, string>
  ) {
    this.client = new LambdaClient({})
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
    const lambdaFunctionName = this.bindings.get(funcName)
    if (!lambdaFunctionName) {
      throw new Error(
        `No Lambda binding for function '${funcName}'. ` +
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

    // Build an API Gateway v2 event for the target Lambda
    const rpcPath = `/mesh/rpc/${encodeURIComponent(funcName)}`
    const apiGatewayEvent = {
      httpMethod: 'POST',
      path: rpcPath,
      headers,
      body: JSON.stringify({ data }),
      isBase64Encoded: false,
      queryStringParameters: null,
      pathParameters: null,
      stageVariables: null,
      requestContext: {
        httpMethod: 'POST',
        path: rpcPath,
        stage: 'prod',
        requestId: crypto.randomUUID(),
        identity: {},
      },
      resource: rpcPath,
    }

    const response = await this.client.send(
      new InvokeCommand({
        FunctionName: lambdaFunctionName,
        Payload: JSON.stringify(apiGatewayEvent),
      })
    )

    if (response.FunctionError) {
      const errorPayload = response.Payload
        ? new TextDecoder().decode(response.Payload)
        : 'Unknown error'
      throw new Error(
        `Mesh RPC call to '${funcName}' failed: Lambda error: ${errorPayload}`
      )
    }

    if (!response.Payload) {
      throw new Error(`Mesh RPC call to '${funcName}' returned no payload`)
    }

    // The Lambda returns an API Gateway response shape
    const lambdaResult = JSON.parse(new TextDecoder().decode(response.Payload))

    if (lambdaResult.statusCode && lambdaResult.statusCode >= 400) {
      throw new Error(
        `Mesh RPC call to '${funcName}' failed: ${lambdaResult.statusCode} ${lambdaResult.body}`
      )
    }

    // Parse the body from the API Gateway response
    const body = lambdaResult.body
    try {
      return parseMeshResult(body)
    } catch {
      return body
    }
  }
}
