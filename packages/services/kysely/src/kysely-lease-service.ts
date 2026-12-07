import type { Lease, LeaseService } from '@pikku/core/services'
import type { Kysely, Selectable } from 'kysely'
import type { KyselyPikkuDB, PikkuLeaseTable } from './kysely-tables.js'
import { appNowMs, leaseUntil } from './kysely-lease-clock.js'
import { requirePikkuSchema } from './schema/index.js'
import { insertOrIgnore, isMysql } from './kysely-upsert.js'
import { leaseSchema } from './schema/lease.schema.js'

/** How many times `acquire` recreates a row a sweep deleted under it. */
const ACQUIRE_ATTEMPTS = 3

const toLease = (row: Selectable<PikkuLeaseTable>): Lease => ({
  key: row.key,
  holder: row.holder,
  token: Number(row.token),
  expiresAt: new Date(Number(row.expiresAt)),
})

/**
 * Leases on the `pikku_lease` table.
 *
 * Use it directly on SQLite. On PostgreSQL and MySQL use
 * `PgKyselyLeaseService` and `MySQLKyselyLeaseService`, which judge every lease
 * on the database's clock rather than on each worker's own.
 *
 * Every statement is one MySQL can run too — no `RETURNING`, no conditional
 * upsert — so the dialects differ only in `nowMs` and `insertIfAbsent`.
 */
export class KyselyLeaseService implements LeaseService {
  private initialized = false

  constructor(protected db: Kysely<KyselyPikkuDB>) {}

  public async init(): Promise<void> {
    if (this.initialized) return
    await requirePikkuSchema(this.db, leaseSchema)
    this.initialized = true
  }

  /** Now, in epoch milliseconds, on the clock leases are judged by. */
  protected nowMs() {
    return appNowMs(isMysql(this.db))
  }

  /** Create the key's row, lapsed, unless it already has one. */
  protected async insertIfAbsent(key: string, holder: string): Promise<void> {
    await insertOrIgnore(
      this.db,
      this.db
        .insertInto('pikkuLease')
        .values({ key, holder, token: 0, expiresAt: 0 }),
      ['key']
    ).execute()
  }

  /**
   * The row is created lapsed and then taken by the same guarded `UPDATE` as
   * any other lapsed lease, so there is one path to holding a key. `token` is
   * assigned first: MySQL evaluates `SET` left to right against the values
   * already assigned, and the holder test must see the previous holder.
   *
   * Whether the update won is read back rather than taken from its row count,
   * because MySQL counts rows changed, not rows matched.
   */
  async acquire(key: string, holder: string, ttlMs: number) {
    for (let attempt = 1; ; attempt++) {
      await this.insertIfAbsent(key, holder)
      const now = this.nowMs()
      await this.db
        .updateTable('pikkuLease')
        .set((eb) => ({
          token: eb
            .case()
            .when(
              eb.and([eb('holder', '=', holder), eb('expiresAt', '>', now)])
            )
            .then(eb.ref('token'))
            .else(eb('token', '+', 1))
            .end(),
          holder,
          expiresAt: leaseUntil(now, ttlMs),
        }))
        .where('key', '=', key)
        .where((eb) =>
          eb.or([eb('holder', '=', holder), eb('expiresAt', '<=', now)])
        )
        .execute()
      const held = await this.readHeld(key, holder)
      // A sweep (`forgetReleased`) can delete the lapsed row between the
      // insert and the update, which then matches nothing. The key is free,
      // not taken: a run that ended can still be unwound under its lease.
      if (held || attempt >= ACQUIRE_ATTEMPTS || (await this.hasRow(key))) {
        return held
      }
    }
  }

  async refresh(lease: Lease, ttlMs: number) {
    const now = this.nowMs()
    await this.db
      .updateTable('pikkuLease')
      .set({ expiresAt: leaseUntil(now, ttlMs) })
      .where('key', '=', lease.key)
      .where('holder', '=', lease.holder)
      .where('token', '=', lease.token)
      .where('expiresAt', '>', now)
      .execute()
    return this.readHeld(lease.key, lease.holder, lease.token)
  }

  async release(lease: Lease) {
    await this.db
      .updateTable('pikkuLease')
      .set({ expiresAt: 0 })
      .where('key', '=', lease.key)
      .where('holder', '=', lease.holder)
      .where('token', '=', lease.token)
      .execute()
  }

  async forget(lease: Lease) {
    await this.db
      .deleteFrom('pikkuLease')
      .where('key', '=', lease.key)
      .where('holder', '=', lease.holder)
      .where('token', '=', lease.token)
      .where('expiresAt', '<=', this.nowMs())
      .execute()
  }

  async forgetReleased(keys: string[]) {
    if (keys.length === 0) return
    await this.db
      .deleteFrom('pikkuLease')
      .where('key', 'in', keys)
      .where('expiresAt', '<=', this.nowMs())
      .execute()
  }

  /**
   * Keys in `[prefix, prefix with its last character raised by one)`, a range
   * on the key index: `key LIKE 'p%'` plus `key > after` has no upper bound.
   */
  async listReleased(prefix: string, after: string | undefined, limit: number) {
    const end =
      prefix.slice(0, -1) +
      String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)
    let query = this.db
      .selectFrom('pikkuLease')
      .select('key')
      .where('key', '>=', prefix)
      .where('key', '<', end)
      .where('expiresAt', '<=', this.nowMs())
    if (after !== undefined) query = query.where('key', '>', after)
    const rows = await query.orderBy('key').limit(limit).execute()
    return rows.map((row) => row.key)
  }

  async get(key: string) {
    const row = await this.db
      .selectFrom('pikkuLease')
      .selectAll()
      .where('key', '=', key)
      .where('expiresAt', '>', this.nowMs())
      .executeTakeFirst()
    return row ? toLease(row) : null
  }

  private async hasRow(key: string) {
    const row = await this.db
      .selectFrom('pikkuLease')
      .select('key')
      .where('key', '=', key)
      .executeTakeFirst()
    return row !== undefined
  }

  private async readHeld(key: string, holder: string, token?: number) {
    let query = this.db
      .selectFrom('pikkuLease')
      .selectAll()
      .where('key', '=', key)
      .where('holder', '=', holder)
      .where('expiresAt', '>', this.nowMs())
    if (token !== undefined) {
      query = query.where('token', '=', token)
    }
    const row = await query.executeTakeFirst()
    return row ? toLease(row) : null
  }
}
