import {
  type ApiGatewayManagementApiClient,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi'
import type { Logger } from '@pikku/core/services'

export const sendMessage = async (
  logger: Logger,
  callbackAPI: ApiGatewayManagementApiClient,
  ConnectionId: string,
  Data: string
): Promise<boolean> => {
  try {
    await callbackAPI.send(new PostToConnectionCommand({ ConnectionId, Data }))
    return true
  } catch (e: any) {
    // TODO: We need to check if it's a 410 and remove the connection if it is
    // Otherwise we need to log the error
    logger.error(e.message)
    return false
  }
}
