import type { MessageRecord, MessagingStore } from '@pikku/core/messaging'
import type { Kysely } from 'kysely'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { insertOrIgnore } from './kysely-upsert.js'
import { messagingSchema, requirePikkuSchema } from './schema/index.js'

export class KyselyMessagingStore implements MessagingStore {
  private initialized = false
  constructor(private readonly db: Kysely<KyselyPikkuDB>) {}
  private async partition(scope: string) {
    if (!this.initialized) {
      await requirePikkuSchema(this.db, messagingSchema)
      this.initialized = true
    }
    const key = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(scope)
    )
    return Array.from(new Uint8Array(key), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('')
  }
  async read(scope: string, id: string) {
    const row = await this.db
      .selectFrom('pikkuMessaging')
      .selectAll()
      .where('partitionKey', '=', await this.partition(scope))
      .where('recordId', '=', id)
      .executeTakeFirst()
    if (row)
      return {
        value:
          typeof row.value === 'string' ? row.value : JSON.stringify(row.value),
        revision: Number(row.revision),
        createdAt: Number(row.createdAt),
        dueAt: row.dueAt === null ? null : Number(row.dueAt),
      }
  }
  async compareAndSet(
    scope: string,
    id: string,
    revision: number,
    record: MessageRecord
  ) {
    const partitionKey = await this.partition(scope)
    const update = { ...record, revision: revision + 1 }
    if (revision === 0) {
      const insert = this.db
        .insertInto('pikkuMessaging')
        .values({ ...update, partitionKey, recordId: id })
      const result = await insertOrIgnore(this.db, insert, [
        'partitionKey',
        'recordId',
      ]).executeTakeFirstOrThrow()
      return Number(result.numInsertedOrUpdatedRows) === 1
    }
    const result = await this.db
      .updateTable('pikkuMessaging')
      .set(update)
      .where('partitionKey', '=', partitionKey)
      .where('recordId', '=', id)
      .where('revision', '=', revision)
      .executeTakeFirstOrThrow()
    return Number(result.numUpdatedRows) === 1
  }
  async list(
    scope: string,
    { dueBy, limit }: { dueBy?: number; limit: number }
  ) {
    const query = this.db
      .selectFrom('pikkuMessaging')
      .select('recordId')
      .where('partitionKey', '=', await this.partition(scope))
      .where('recordId', '!=', 'configuration')
    const sorted =
      dueBy === undefined
        ? query.orderBy('createdAt', 'desc')
        : query.where('dueAt', '<=', dueBy).orderBy('dueAt', 'asc')
    return (await sorted.orderBy('recordId').limit(limit).execute()).map(
      (row) => row.recordId
    )
  }
}
