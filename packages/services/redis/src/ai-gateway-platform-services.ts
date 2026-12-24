import type { CacheService } from '@pikku/core/cache'
import { pikkuPlatformServices } from '@pikku/core/lifecycle'
import type {
  AIGatewayCacheService,
  CompiledAtomicFunction,
} from '@pikku/core/services'
import { RedisAIGatewayCacheService } from './redis-ai-gateway-cache-service.js'

interface GatewayCacheServices {
  aiGatewayCache: AIGatewayCacheService & { stop?(): void }
  assignmentCache: CacheService
}

interface GatewayCacheConfig {
  prefix?: string
  atomicFunctions: readonly CompiledAtomicFunction[]
  /** Several URLs name nodes of one cluster, so a start survives a lost node. */
  connection: () => Promise<{
    url: string | readonly string[]
    supervised?: boolean
  }>
}

export const redisAIGatewayPlatformServices = pikkuPlatformServices<
  GatewayCacheServices,
  GatewayCacheConfig
>(
  async (
    { prefix, connection, atomicFunctions },
    host,
    { requiredServices }
  ) => {
    if (!requiredServices.includes('aiGateway') || host.aiGatewayCache)
      return {}
    if (!prefix)
      throw new Error(
        'Set AI_GATEWAY_PREFIX to a unique namespace for this gateway'
      )
    const { url, supervised } = await connection()
    const services = await RedisAIGatewayCacheService.connect(
      url,
      atomicFunctions,
      prefix,
      supervised
    )
    return host.assignmentCache
      ? { aiGatewayCache: services.aiGatewayCache }
      : services
  }
)
