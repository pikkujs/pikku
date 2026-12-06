import type { Kysely } from 'kysely'
import {
  assertCacheTtl,
  cacheSetting,
  decodeCacheValue,
  encodeCacheValue,
  type CacheService,
} from '@pikku/core/cache'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { requirePikkuSchema } from './schema/index.js'
import { cacheSchema } from './schema/cache.schema.js'
import { INSERTED, upsert } from './kysely-upsert.js'

/** How often expired rows are deleted when nothing else is configured. */
const DEFAULT_SWEEP_INTERVAL_MS = 60_000

/**
 * A cache on the `pikku_cache` table: the easy start for an app that already
 * has a database. Move to Redis or Cloudflare KV once keys get hot or many
 * writers share them.
 *
 * Every row has an expiry. An expired row reads as a miss and is deleted when
 * read, and `init()` starts a sweep that deletes all expired rows every
 * `sweepIntervalMs` (the `PIKKU_CACHE_SWEEP_INTERVAL_MS` variable, then
 * `config.cache.sweepIntervalMs`, then one minute) until `stop()`.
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
    private options: { sweepIntervalMs?: number; now?: () => number } = {}
  ) {
    this.now = options.now ?? Date.now
  }

  public async init(): Promise<void> {
    if (this.initialized) return
    await requirePikkuSchema(this.db, cacheSchema)
    this.initialized = true
    const every =
      cacheSetting('sweepIntervalMs', this.options) ?? DEFAULT_SWEEP_INTERVAL_MS
    this.timer = setInterval(() => {
      // A failed sweep is tried again on the next tick.
      this.deleteExpired().catch(() => {})
    }, every)
    this.timer.unref()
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
    // `SerializePlugin` parses JSON-looking text on the way out, so the text
    // may already be a value.
    return decodeCacheValue(
      typeof row.value === 'string' ? row.value : JSON.stringify(row.value)
    )
  }

  async set(
    key: string,
    value: unknown,
    options: { ttl: number }
  ): Promise<void> {
    assertCacheTtl(options.ttl)
    await upsert(
      this.db,
      this.db.insertInto('pikkuCache').values({
        key,
        value: encodeCacheValue(value),
        expiresAt: this.now() + options.ttl,
      }),
      ['key'],
      { value: INSERTED, expiresAt: INSERTED }
    ).execute()
  }

  async del(key: string): Promise<void> {
    await this.db.deleteFrom('pikkuCache').where('key', '=', key).execute()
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
