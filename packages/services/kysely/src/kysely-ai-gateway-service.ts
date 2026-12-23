import type { Kysely } from 'kysely'
import type {
  AIGatewayModelAssignment,
  AIGatewayService,
} from '@pikku/core/services'
import { insertOrIgnore } from './kysely-upsert.js'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { aiGatewaySchema, requirePikkuSchema } from './schema/index.js'

export type AIGatewayDB = Pick<KyselyPikkuDB, 'aiGatewayModelAssignments'>

export class KyselyAIGatewayService implements AIGatewayService {
  constructor(
    private readonly db: Kysely<AIGatewayDB>,
    private readonly namespace: string
  ) {}

  async init() {
    await requirePikkuSchema(this.db, aiGatewaySchema)
  }

  async seedModelAssignments(bindings: ReadonlyMap<string, string>) {
    if (!bindings.size) return
    const insert = this.db.insertInto('aiGatewayModelAssignments').values(
      Array.from(bindings, ([alias, target]) => ({
        namespace: this.namespace,
        alias,
        target,
        revision: 0,
        updatedBy: null,
      }))
    )
    await insertOrIgnore(this.db, insert, ['namespace', 'alias']).execute()
  }

  getModelAssignment(alias: string) {
    return this.db
      .selectFrom('aiGatewayModelAssignments')
      .select(['alias', 'target', 'revision'])
      .where('namespace', '=', this.namespace)
      .where('alias', '=', alias)
      .executeTakeFirst()
  }

  async updateModelAssignment(
    { alias, target, revision }: AIGatewayModelAssignment,
    actor: string
  ) {
    const { numUpdatedRows } = await this.db
      .updateTable('aiGatewayModelAssignments')
      .set({ target, revision: revision + 1, updatedBy: actor })
      .where('namespace', '=', this.namespace)
      .where('alias', '=', alias)
      .where('revision', '=', revision)
      .executeTakeFirstOrThrow()
    if (!numUpdatedRows) return undefined
    return { alias, target, revision: revision + 1 }
  }
}
