import type { Kysely } from 'kysely'
import {
  assertCacheTtl,
  decodeCacheValue,
  encodeCacheValue,
  type CacheService,
} from '@pikku/core/cache'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { requirePikkuSchema } from './schema/index.js'
import { cacheSchema } from './schema/cache.schema.js'
import { INSERTED, upsert } from './kysely-upsert.js'

const DELETE_BATCH = 500

/**
 * A cache on the `pikku_cache` table: the easy start for an app that already
 * has a database. Move to Redis or Cloudflare KV once keys get hot or many
 * writers share them.
 *
 * Every row has an expiry. An expired row reads as a miss and is deleted when
 * read, and `init()` starts a sweep every `sweepIntervalMs` (default one
 * minute) until `stop()`; `sweepIntervalMs: 0` starts no timer, for hosts that
 * call `sweep()` themselves. It deletes all expired rows, then the rows closest to
 * expiry beyond `maxEntries` (default 10,000).
 *
 * `bigint` columns come back as strings from some drivers, hence `Number(...)`.
 * On MySQL a key over 255 characters fails at insert.
 */
export class KyselyCacheService implements CacheService {
  private initialized = false
  private timer?: ReturnType<typeof setInterval>
  private now: () => number

  constructor(
    protected db: Kysely<KyselyPikkuDB>,
    private options: {
      sweepIntervalMs?: number
      maxEntries?: number
      now?: () => number
    } = {}
  ) {
    this.now = options.now ?? Date.now
  }

  public async init(): Promise<void> {
    if (this.initialized) return
    await requirePikkuSchema(this.db, cacheSchema)
    this.initialized = true
    const interval = this.options.sweepIntervalMs ?? 60_000
    if (interval <= 0) return
    this.timer = setInterval(() => {
      // A failed sweep is tried again on the next tick.
      this.sweep().catch((error) =>
        console.error('KyselyCacheService sweep failed', error)
      )
    }, interval)
    this.timer.unref?.()
  }

  public async stop(): Promise<void> {
    clearInterval(this.timer)
    this.timer = undefined
  }

  async get(key: string): Promise<unknown> {
    const row = await this.db
      .selectFrom('pikkuCache')
      .select(['value', 'expiresAt'])
      .where('key', '=', key)
      .executeTakeFirst()
    if (!row) return undefined
    const now = this.now()
    if (Number(row.expiresAt) <= now) {
      // Guarded, so a row a concurrent `set` just renewed is left alone.
      await this.db
        .deleteFrom('pikkuCache')
        .where('key', '=', key)
        .where('expiresAt', '<=', now)
        .execute()
      return undefined
    }
    // `SerializePlugin` parses JSON-looking text on the way out, so `value`
    // is only text when it was not parsed.
    return typeof row.value === 'string'
      ? decodeCacheValue(row.value)
      : row.value
  }

  async set(
    key: string,
    value: unknown,
    options: { ttl: number }
  ): Promise<void> {
    assertCacheTtl(options?.ttl)
    await upsert(
      this.db,
      this.db.insertInto('pikkuCache').values({
        key,
        value: encodeCacheValue(value),
        expiresAt: this.now() + options.ttl * 1000,
      }),
      ['key'],
      { value: INSERTED, expiresAt: INSERTED }
    ).execute()
  }

  async del(key: string): Promise<void> {
    await this.db.deleteFrom('pikkuCache').where('key', '=', key).execute()
  }

  /** Deletes expired rows, then the rows closest to expiry past `maxEntries`. */
  async sweep(): Promise<void> {
    await this.deleteExpired()
    const max = this.options.maxEntries ?? 10_000
    const { count } = await this.db
      .selectFrom('pikkuCache')
      .select((eb) => eb.fn.countAll().as('count'))
      .executeTakeFirstOrThrow()
    const extra = Number(count) - max
    if (extra <= 0) return
    const keys = await this.db
      .selectFrom('pikkuCache')
      .select('key')
      .orderBy('expiresAt')
      .limit(extra)
      .execute()
    for (let i = 0; i < keys.length; i += DELETE_BATCH) {
      await this.db
        .deleteFrom('pikkuCache')
        .where(
          'key',
          'in',
          keys.slice(i, i + DELETE_BATCH).map((row) => row.key)
        )
        .execute()
    }
  }

  /** Deletes every expired row and returns how many there were. */
  async deleteExpired(): Promise<number> {
    const result = await this.db
      .deleteFrom('pikkuCache')
      .where('expiresAt', '<=', this.now())
      .executeTakeFirst()
    return Number(result.numDeletedRows)
  }
}
