import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import type { JWTService } from '@pikku/core/services'
import {
  createInvocationAudit,
  LocalSecretService,
  LocalVariablesService,
} from '@pikku/core/services'
import type { AuditEvent } from '@pikku/core/services'
import { CustomLogger } from './services/custom-logger.service.js'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'
import { requiredSingletonServices } from '#pikku/pikku-services.gen.js'

export const createConfig = pikkuConfig(async () => {
  return {}
})

/**
 * This function creates the singleton services used by the application and is created once on start.
 * It's important to use the types here, as the pikku CLI uses them to improve the development experience!
 */
export const createSingletonServices = pikkuServices(
  async (
    config,
    existingServices
  ): Promise<Partial<Omit<RequiredSingletonServices, 'auth'>>> => {
    const variables = existingServices?.variables || new LocalVariablesService()
    const secrets =
      existingServices?.secrets || new LocalSecretService(variables)
    const logger = new CustomLogger()

    const schema = new CFWorkerSchemaService(logger)

    // Only create JWT service if it's actually needed
    let jwt: JWTService | undefined
    if (requiredSingletonServices.jwt) {
      const { JoseJWTService } = await import('@pikku/jose')
      jwt = new JoseJWTService(
        async () => [
          {
            id: 'my-key',
            value: 'the-yellow-puppet',
          },
        ],
        logger
      )
    }

    return {
      config,
      logger,
      variables,
      secrets,
      schema,
      jwt,
      workflowService: existingServices?.workflowService,
      queueService: existingServices?.queueService,
      schedulerService: existingServices?.schedulerService,
      greetingStore: { greet: (name: string) => `Hello from store, ${name}!` },
      auditSink: { record: () => {} },
    }
  }
)

/**
 * This function creates the wire services on each request.
 * It's important to use the type CreateWireServices here, as the pikku CLI uses them to improve the development experience!
 */
let wireServicesBuildCount = 0
export const wireServicesBuilt = (): number => wireServicesBuildCount
export const closedStamps: string[] = []
let auditedStoreCloseCount = 0
export const auditedStoresClosed = (): number => auditedStoreCloseCount

const createStamp = () => {
  const id = crypto.randomUUID()
  return { id, close: () => void closedStamps.push(id) }
}
export const auditEvents: AuditEvent[] = []

export const createWireServices = pikkuWireServices(
  async (singletonServices, wire) => {
    wireServicesBuildCount++
    // On a channel the connection's own wire services are handed in.
    const requestStamp =
      (singletonServices as { requestStamp?: ReturnType<typeof createStamp> })
        .requestStamp ?? createStamp()
    if (!wire.audit) {
      return { requestStamp }
    }
    // As an audit factory wraps kysely: it replaces a singleton.
    return {
      requestStamp,
      greetingStore: {
        greet: (name: string) => `Audited hello, ${name}!`,
        close: () => void auditedStoreCloseCount++,
      },
      auditLog: createInvocationAudit(
        { audit: async (event) => void auditEvents.push(event) },
        wire
      ),
    }
  }
)
