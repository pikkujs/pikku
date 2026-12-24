import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import type { Kysely } from 'kysely'
import type { ContentService } from '@pikku/core/services'
import { LoroService, type LoroOptions, type LoroStorage } from '@pikku/loro'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { requirePikkuSchema, loroSchema } from './schema/index.js'

export interface KyselyLoroOptions extends LoroOptions {
  kysely: Kysely<KyselyPikkuDB>
  collection?: string
  content?: Pick<ContentService, 'readFileAsBuffer' | 'writeFile'>
  bucket?: string
}

function storage({
  kysely,
  collection = 'default',
  content,
  bucket = 'loro',
  onError = console.error,
}: KyselyLoroOptions): LoroStorage {
  return {
    async read(documentId, through) {
      let rows = kysely
        .selectFrom('pikkuLoroUpdates')
        .where('collection', '=', collection)
        .where('documentId', '=', documentId)
      if (through !== undefined) rows = rows.where('version', '<=', through)
      let snapshot
      if (content) {
        const row = await rows
          .select(['snapshotKey', 'version'])
          .where('snapshotKey', 'is not', null)
          .orderBy('version', 'desc')
          .limit(1)
          .executeTakeFirst()
        if (row?.snapshotKey) {
          try {
            const bytes = await content.readFileAsBuffer({
              bucket,
              key: row.snapshotKey,
              visibility: 'private',
            })
            snapshot = { version: row.version, bytes }
          } catch (error) {
            // The complete update log remains available without the snapshot.
            onError(error)
          }
        }
      }
      const result = await rows
        .select(['version', 'author', 'payload'])
        .where('version', '>', snapshot?.version ?? 0)
        .orderBy('version')
        .execute()
      return {
        snapshot,
        updates: result.map(({ version, author, payload }) => ({
          version,
          author,
          bytes: Buffer.from(payload.slice(1), 'base64'),
        })),
      }
    },
    async append(documentId, { version, author, bytes, metadata }) {
      const result = await kysely
        .insertInto('pikkuLoroUpdates')
        .values({
          collection,
          documentId,
          version,
          author,
          payload: ':' + Buffer.from(bytes).toString('base64'),
          metadata: metadata === undefined ? null : ':' + metadata,
          snapshotKey: null,
        })
        .onConflict((oc) =>
          oc.columns(['collection', 'documentId', 'version']).doNothing()
        )
        .executeTakeFirstOrThrow()
      return result.numInsertedOrUpdatedRows === 1n
    },
    snapshot: content
      ? async (documentId, version, bytes) => {
          const key = randomUUID() + '.loro'
          if (
            !(await content.writeFile({
              bucket,
              key,
              visibility: 'private',
              stream: Readable.from([Buffer.from(bytes)]),
            }))
          )
            throw new Error('Failed to store Loro snapshot')
          await kysely
            .updateTable('pikkuLoroUpdates')
            .set({ snapshotKey: key })
            .where('collection', '=', collection)
            .where('documentId', '=', documentId)
            .where('version', '=', version)
            .execute()
        }
      : undefined,
  }
}

export class KyselyLoroService extends LoroService {
  constructor(private readonly config: KyselyLoroOptions) {
    super(storage(config), config)
  }
  async init() {
    await requirePikkuSchema(this.config.kysely, loroSchema)
  }
  private rows() {
    return this.config.kysely
      .selectFrom('pikkuLoroUpdates')
      .where('collection', '=', this.config.collection ?? 'default')
  }
  async list() {
    const rows = await this.rows()
      .select('documentId')
      .where('version', '=', 1)
      .orderBy('documentId')
      .execute()
    return rows.map(({ documentId }) => documentId)
  }
  async history(id: string, through: number, limit = 100) {
    const rows = await this.rows()
      .select(['version', 'metadata', 'author', 'createdAt'])
      .where('documentId', '=', id)
      .where('version', '<=', through)
      .orderBy('version', 'desc')
      .limit(limit)
      .execute()
    return rows.map(({ metadata, ...entry }) => ({
      ...entry,
      metadata: metadata?.slice(1),
    }))
  }
}
