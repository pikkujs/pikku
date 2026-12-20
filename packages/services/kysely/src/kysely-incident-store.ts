import type { IncidentStore, IncidentState } from '@pikku/core/incidents'
import type { Kysely } from 'kysely'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { insertOrIgnore } from './kysely-upsert.js'
import { incidentsSchema, requirePikkuSchema } from './schema/index.js'

async function groupId(key: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key)
  )
  return Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')
}
export class KyselyIncidentStore implements IncidentStore {
  private initialized = false
  constructor(private readonly db: Kysely<KyselyPikkuDB>) {}
  async init() {
    if (this.initialized) return
    await requirePikkuSchema(this.db, incidentsSchema)
    this.initialized = true
  }
  async read(key: string) {
    await this.init()
    const row = await this.db
      .selectFrom('pikkuIncidentGroup')
      .select(['revision', 'snapshot'])
      .where('groupId', '=', await groupId(key))
      .executeTakeFirst()
    if (!row) return
    const state: IncidentState =
      typeof row.snapshot === 'string' ? JSON.parse(row.snapshot) : row.snapshot
    return { revision: Number(row.revision), state }
  }
  async compareAndSet(key: string, revision: number, state: IncidentState) {
    await this.init()
    const token = await groupId(key)
    const update = { revision: revision + 1, snapshot: JSON.stringify(state) }
    if (revision === 0) {
      const result = await insertOrIgnore(
        this.db,
        this.db
          .insertInto('pikkuIncidentGroup')
          .values({ groupId: token, ...update }),
        ['groupId']
      ).executeTakeFirstOrThrow()
      return Number(result.numInsertedOrUpdatedRows) === 1
    }
    const result = await this.db
      .updateTable('pikkuIncidentGroup')
      .set(update)
      .where('groupId', '=', token)
      .where('revision', '=', revision)
      .executeTakeFirstOrThrow()
    return Number(result.numUpdatedRows) === 1
  }
}
