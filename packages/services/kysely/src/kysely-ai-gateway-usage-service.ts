import type { Kysely } from 'kysely'
import type {
  AIGatewayReceipt,
  AIGatewayUsageService,
} from '@pikku/core/services'
import { ServiceUnavailableError } from '@pikku/core/errors'
import { insertOrIgnore } from './kysely-upsert.js'
import { aiGatewayUsageSchema, requirePikkuSchema } from './schema/index.js'

export interface AIGatewayUsageDB {
  aiGatewayUsage: AIGatewayReceipt
}

export class KyselyAIGatewayUsageService implements AIGatewayUsageService {
  constructor(private readonly db: Kysely<AIGatewayUsageDB>) {}

  async init() {
    await requirePikkuSchema(this.db, aiGatewayUsageSchema)
  }

  async write(rows: readonly AIGatewayReceipt[]) {
    if (!rows.length) return
    try {
      await this.db.transaction().execute(async (tx) => {
        const insert = tx
          .insertInto('aiGatewayUsage')
          .values(rows.map(({ id, payload }) => ({ id, payload })))
        await insertOrIgnore(tx, insert, ['id']).execute()
        const saved = await tx
          .selectFrom('aiGatewayUsage')
          .select(['id', 'payload'])
          .where(
            'id',
            'in',
            rows.map((row) => row.id)
          )
          .execute()
        const payloads = new Map(saved.map((row) => [row.id, row.payload]))
        if (rows.some((row) => payloads.get(row.id) !== row.payload))
          throw new Error('Conflicting receipt replay')
      })
    } catch {
      throw new ServiceUnavailableError('Usage import failed')
    }
  }
}
