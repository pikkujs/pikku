import { pikkuPlatformServices } from '@pikku/core/lifecycle'
import {
  ConsoleLogger,
  type Logger,
  type AIGatewayService,
  type AIGatewayUsageService,
} from '@pikku/core/services'
import {
  aiGatewaySchema,
  aiGatewayUsageSchema,
  applyPikkuSchemas,
  hasPikkuSchema,
  KyselyAIGatewayService,
  KyselyAIGatewayUsageService,
  type KyselyPikkuDB,
} from '@pikku/kysely'
import { PikkuKysely } from './pikku-kysely.js'

interface GatewayDatabaseServices {
  logger: Logger
  gatewayDatabase: PikkuKysely<KyselyPikkuDB>
  aiGatewayService: AIGatewayService
  aiGatewayUsageService: AIGatewayUsageService
}

interface GatewayDatabaseConfig {
  prefix?: string
  assignments: boolean
  usage: boolean
  /** Only request provisioning for databases managed by this application. */
  connection: () => Promise<{ url: string; provision?: boolean } | undefined>
}

async function provisionGateway(db: PikkuKysely<KyselyPikkuDB>['kysely']) {
  for (const schema of [aiGatewaySchema, aiGatewayUsageSchema]) {
    if (!(await hasPikkuSchema(db, schema))) {
      await applyPikkuSchemas(db, [schema])
    }
  }
  // Existing inboxes used UUIDs. Receipt IDs are opaque strings.
  const tables = await db.introspection.getTables()
  const inbox = tables.find((table) => table.name === 'ai_gateway_usage')
  if (
    inbox?.columns.some(
      (column) => column.name === 'id' && column.dataType === 'uuid'
    )
  ) {
    await db.schema
      .alterTable('aiGatewayUsage')
      .alterColumn('id', (column) => column.setDataType('text'))
      .execute()
  }
}

export const postgresAIGatewayPlatformServices = pikkuPlatformServices<
  GatewayDatabaseServices,
  GatewayDatabaseConfig
>(async (config, host, { requiredServices }) => {
  if (!requiredServices.includes('aiGateway')) return {}
  const assignments = config.assignments && !host.aiGatewayService
  const usage = config.usage && !host.aiGatewayUsageService
  if (!assignments && !usage) return {}
  const connection = await config.connection()
  if (!connection) return {}
  if (assignments && !config.prefix)
    throw new Error('Set AI_GATEWAY_PREFIX for model assignments')
  const database = new PikkuKysely<KyselyPikkuDB>(
    host.logger ?? new ConsoleLogger(),
    connection.url,
    undefined,
    { maxPool: 2 }
  )
  const services: Partial<GatewayDatabaseServices> = {
    gatewayDatabase: database,
  }
  try {
    if (connection.provision) await provisionGateway(database.kysely)
    if (assignments && config.prefix) {
      const store = new KyselyAIGatewayService(database.kysely, config.prefix)
      await store.init()
      services.aiGatewayService = store
    }
    if (usage) {
      const writer = new KyselyAIGatewayUsageService(database.kysely)
      await writer.init()
      services.aiGatewayUsageService = writer
    }
    return services
  } catch (error) {
    await database.stop()
    throw error
  }
})
