import type { Kysely } from 'kysely'
import type {
  AttentionResult,
  AttentionResultStore,
  AttentionScore,
  AttentionStatus,
} from '@pikku/core/attention-func'
import type { KyselyPikkuDB, PikkuAttentionTable } from './kysely-tables.js'
import { requirePikkuSchema } from './schema/index.js'
import { attentionSchema } from './schema/attention.schema.js'
import { INSERTED, insertOrIgnore, upsert } from './kysely-upsert.js'

/** `SerializePlugin` parses JSON-looking text on the way out. */
const parseScore = (value: unknown): AttentionScore =>
  (typeof value === 'string' ? JSON.parse(value) : value) as AttentionScore

const toResult = (row: PikkuAttentionTable): AttentionResult => ({
  projectKey: row.projectKey,
  widget: row.widget,
  status: row.status as AttentionStatus,
  ...(row.score ? { score: parseScore(row.score) } : {}),
  ...(row.error !== null ? { error: row.error } : {}),
  // `bigint` comes back as a string from some drivers.
  updatedAt: new Date(Number(row.updatedAt)),
})

/**
 * Attention results on the `pikku_attention` table, so every worker and
 * instance sees which projects asked and what the last check found.
 */
export class KyselyAttentionResultStore implements AttentionResultStore {
  private initialized = false

  constructor(protected db: Kysely<KyselyPikkuDB>) {}

  public async init(): Promise<void> {
    if (this.initialized) return
    await requirePikkuSchema(this.db, attentionSchema)
    this.initialized = true
  }

  async put(result: AttentionResult): Promise<void> {
    await this.init()
    await upsert(
      this.db,
      this.db.insertInto('pikkuAttention').values({
        widget: result.widget,
        projectKey: result.projectKey,
        status: result.status,
        score: result.score ? JSON.stringify(result.score) : null,
        error: result.error ?? null,
        updatedAt: result.updatedAt.getTime(),
      }),
      ['widget', 'projectKey'],
      {
        status: INSERTED,
        score: INSERTED,
        error: INSERTED,
        updatedAt: INSERTED,
      }
    ).execute()
  }

  async get(projectKey: string, widget: string) {
    await this.init()
    const row = await this.db
      .selectFrom('pikkuAttention')
      .selectAll()
      .where('widget', '=', widget)
      .where('projectKey', '=', projectKey)
      .where('status', 'is not', null)
      .executeTakeFirst()
    return row ? toResult(row) : undefined
  }

  async list(projectKey: string) {
    await this.init()
    const rows = await this.db
      .selectFrom('pikkuAttention')
      .selectAll()
      .where('projectKey', '=', projectKey)
      .where('status', 'is not', null)
      .orderBy('widget')
      .execute()
    return rows.map(toResult)
  }

  async projectKeys(widget: string) {
    await this.init()
    const rows = await this.db
      .selectFrom('pikkuAttention')
      .select('projectKey')
      .where('widget', '=', widget)
      .orderBy('projectKey')
      .execute()
    return rows.map((row) => row.projectKey)
  }

  async watch(projectKey: string, widget: string): Promise<void> {
    await this.init()
    await insertOrIgnore(
      this.db,
      this.db.insertInto('pikkuAttention').values({
        widget,
        projectKey,
        status: null,
        score: null,
        error: null,
        updatedAt: null,
      }),
      ['widget', 'projectKey']
    ).execute()
  }
}
