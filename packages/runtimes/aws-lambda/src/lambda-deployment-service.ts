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
import type { DeploymentConfig } from '@pikku/core/services'
import type { JWTService } from '@pikku/core/services'
import type { SecretService } from '@pikku/core/services'
import {
  MeshDeploymentService,
  type MeshRequest,
  type MeshResponse,
} from '@pikku/core/mesh'

export class LambdaDeploymentService extends MeshDeploymentService {
  private client: LambdaClient
  private bindings: Map<string, string>

  constructor(
    jwt: JWTService | undefined,
    secrets: SecretService,
    functionBindings: Record<string, string>
  ) {
    super(jwt, secrets)
    this.client = new LambdaClient({})
    this.bindings = new Map(Object.entries(functionBindings))
  }

  async init(): Promise<void> {}
  async start(_config: DeploymentConfig): Promise<void> {}
  async stop(): Promise<void> {}

  protected async send(
    funcName: string,
    { path, headers, body }: MeshRequest
  ): Promise<MeshResponse> {
    const lambdaFunctionName = this.bindings.get(funcName)
    if (!lambdaFunctionName) {
      throw new Error(
        `No Lambda binding for function '${funcName}'. ` +
          `Available bindings: ${[...this.bindings.keys()].join(', ')}`
      )
    }

    // Build an API Gateway v2 event for the target Lambda
    const apiGatewayEvent = {
      httpMethod: 'POST',
      path,
      headers,
      body,
      isBase64Encoded: false,
      queryStringParameters: null,
      pathParameters: null,
      stageVariables: null,
      requestContext: {
        httpMethod: 'POST',
        path,
        stage: 'prod',
        requestId: crypto.randomUUID(),
        identity: {},
      },
      resource: path,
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
    const result = JSON.parse(new TextDecoder().decode(response.Payload))
    return { status: result.statusCode ?? 200, body: result.body }
  }
}
