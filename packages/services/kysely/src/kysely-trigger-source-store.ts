import type {
  DeclaredTriggerSource,
  MessagingStatus,
  MessagingStatusPatch,
  ListenerState,
  ListenerStatus,
  ListenerStatusPatch,
  TriggerSourceResult,
  TriggerSourceRow,
  TriggerSourceStore,
} from '@pikku/core/services'
import { sql, type Kysely, type Selectable } from 'kysely'
import type {
  KyselyPikkuDB,
  PikkuMessagingStatusTable,
  PikkuListenerStatusTable,
  PikkuTriggerSourceTable,
} from './kysely-tables.js'
import { hasPikkuSchema, requirePikkuSchema } from './schema/index.js'
import { isMysql, upsert } from './kysely-upsert.js'
import { triggerSourceSchema } from './schema/trigger-source.schema.js'
import { runtimeStatusSchema } from './schema/runtime-status.schema.js'

const parseState = (value: unknown) => {
  if (!value) return null
  if (typeof value !== 'string') return value as Record<string, unknown>
  try {
    return JSON.parse(value) as Record<string, unknown>
  } catch {
    return null
  }
}

const toRow = (row: Selectable<PikkuTriggerSourceTable>): TriggerSourceRow => ({
  name: row.name,
  kind: row.kind as TriggerSourceRow['kind'],
  baseUrl: row.baseUrl,
  labelPrefix: row.labelPrefix,
  declared: !!row.declared,
  enabled: !!row.enabled,
  status: row.status,
  state: parseState(row.state),
  detail: row.detail,
  updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
})

const iso = (value: Date | string | null) =>
  value ? new Date(value).toISOString() : null

const toListenerStatus = (
  row: Selectable<PikkuListenerStatusTable>
): ListenerStatus => ({
  name: row.name,
  state: row.state as ListenerState,
  startedAt: iso(row.startedAt),
  lastFiredAt: iso(row.lastFiredAt),
  error: row.errorAt
    ? { at: iso(row.errorAt)!, message: row.errorMessage ?? '' }
    : null,
})

const toMessagingStatus = (
  row: Selectable<PikkuMessagingStatusTable>
): MessagingStatus => ({
  name: row.name,
  verifiedAt: iso(row.verifiedAt),
  lastMessageAt: iso(row.lastMessageAt),
  rejected: row.rejectedAt
    ? { at: iso(row.rejectedAt)!, reason: row.rejectedReason ?? '' }
    : null,
})

const date = (value: string | null) => (value ? new Date(value) : null)

export type KyselyTriggerSourceStoreOptions = {
  /** Where the one-time "status is off" warning goes. Defaults to `console.warn`. */
  warn?: (message: string) => void
  /** First wait before looking for the status tables again after they were missing or the look failed. Doubles up to ten minutes. Default 30s. */
  recheckMs?: number
  now?: () => number
}

const RECHECK_CEILING_MS = 10 * 60_000

/**
 * `value`, unless a stored `clocks` column is already past `at`: what an older
 * write that arrives late, or one from a replaced process, may not overwrite.
 * Columns are qualified by table because Postgres finds a bare one ambiguous
 * with `excluded` in an upsert.
 */
const unlessPast = (
  table: 'pikkuListenerStatus' | 'pikkuMessagingStatus',
  clocks: string[],
  at: Date,
  column: string,
  value: unknown
) => {
  const current = sql.join(
    clocks.map((clock) => {
      const stored = sql.ref(`${table}.${clock}`)
      return sql`(${stored} is null or ${stored} <= ${at})`
    }),
    sql` and `
  )
  return sql`case when ${current} then ${value} else ${sql.ref(`${table}.${column}`)} end`
}

export class KyselyTriggerSourceStore implements TriggerSourceStore {
  private initialized = false
  /** True once the runtime-status tables have been found. */
  private statusTables = false
  private nextCheckAt = 0
  private recheckAfter: number
  private checking: Promise<void> | undefined
  private warnedMissing = false
  private warnedUnreadable = false
  private warn: (message: string) => void
  private now: () => number

  constructor(
    private db: Kysely<KyselyPikkuDB>,
    options: KyselyTriggerSourceStoreOptions = {}
  ) {
    this.warn = options.warn ?? ((message) => console.warn(message))
    this.now = options.now ?? Date.now
    this.recheckAfter = options.recheckMs ?? 30_000
  }

  public async init(): Promise<void> {
    if (this.initialized) return
    await requirePikkuSchema(this.db, triggerSourceSchema)
    await this.checkStatusTables()
    this.initialized = true
  }

  /**
   * Looks for the runtime-status tables. Missing tables and a failed look both
   * leave status off, with one warning each, and neither is final: the next
   * status call after a growing delay (30s up to 10 minutes) looks again, so an
   * app that migrates while running, or hit a blip, recovers without a restart.
   */
  private async checkStatusTables(): Promise<void> {
    try {
      this.statusTables = await hasPikkuSchema(this.db, runtimeStatusSchema)
      if (this.statusTables) return
      if (!this.warnedMissing) {
        this.warnedMissing = true
        this.warn(
          'Runtime status is off: the pikku_listener_status and pikku_messaging_status tables are missing. Run `pikku db generate` then `pikku db migrate`.'
        )
      }
    } catch (error) {
      if (!this.warnedUnreadable) {
        this.warnedUnreadable = true
        this.warn(
          `Runtime status is off: could not check for its tables (${error instanceof Error ? error.message : String(error)}). Will retry.`
        )
      }
    }
    this.nextCheckAt = this.now() + this.recheckAfter
    this.recheckAfter = Math.min(this.recheckAfter * 2, RECHECK_CEILING_MS)
  }

  private async statusReady(): Promise<boolean> {
    if (this.statusTables) return true
    if (!this.initialized || this.now() < this.nextCheckAt) return false
    this.checking ??= this.checkStatusTables().finally(() => {
      this.checking = undefined
    })
    await this.checking
    return this.statusTables
  }

  async syncTriggerSources(sources: DeclaredTriggerSource[]): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      for (const { name, kind, baseUrl, labelPrefix } of sources) {
        const address = {
          ...(baseUrl !== undefined ? { baseUrl } : {}),
          ...(labelPrefix !== undefined ? { labelPrefix } : {}),
        }
        await upsert(
          trx,
          trx
            .insertInto('pikkuTriggerSource')
            .values({ name, kind, declared: true, ...address }),
          ['name'],
          { kind, declared: true, ...address }
        ).execute()
      }
      const markStale = trx
        .updateTable('pikkuTriggerSource')
        .set({ declared: false })
      await (
        sources.length > 0
          ? markStale.where(
              'name',
              'not in',
              sources.map((s) => s.name)
            )
          : markStale
      ).execute()
    })
  }

  async listTriggerSources(): Promise<TriggerSourceRow[]> {
    const rows = await this.db
      .selectFrom('pikkuTriggerSource')
      .selectAll()
      .orderBy('name')
      .execute()
    return rows.map(toRow)
  }

  async getTriggerSource(name: string): Promise<TriggerSourceRow | null> {
    const row = await this.db
      .selectFrom('pikkuTriggerSource')
      .selectAll()
      .where('name', '=', name)
      .executeTakeFirst()
    return row ? toRow(row) : null
  }

  async recordTriggerSource(
    name: string,
    result: TriggerSourceResult
  ): Promise<void> {
    const { numUpdatedRows } = await this.db
      .updateTable('pikkuTriggerSource')
      .set({
        status: result.status,
        ...(result.state !== undefined
          ? { state: result.state ? JSON.stringify(result.state) : null }
          : {}),
        detail: result.detail ?? null,
        updatedAt: new Date(),
      })
      .where('name', '=', name)
      .executeTakeFirst()
    if (!numUpdatedRows) {
      throw new Error(`Unknown trigger source: ${name}`)
    }
  }

  async setTriggerSourceEnabled(name: string, enabled: boolean): Promise<void> {
    const { numUpdatedRows } = await this.db
      .updateTable('pikkuTriggerSource')
      .set({ enabled })
      .where('name', '=', name)
      .executeTakeFirst()
    if (!numUpdatedRows) {
      throw new Error(`Unknown trigger source: ${name}`)
    }
  }

  async deleteTriggerSource(name: string): Promise<void> {
    await this.db
      .deleteFrom('pikkuTriggerSource')
      .where('name', '=', name)
      .execute()
  }

  async recordListenerStatus(
    name: string,
    patch: ListenerStatusPatch
  ): Promise<void> {
    if (!(await this.statusReady())) return
    const startedAt = date(patch.startedAt ?? null)
    const errorAt = date(patch.error?.at ?? null)
    // MySQL rounds to whole seconds, which could store a start later than the
    // one this process goes on to stop with.
    if (isMysql(this.db)) {
      startedAt?.setMilliseconds(0)
      errorAt?.setMilliseconds(0)
    }
    const lifecycle = {
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.startedAt !== undefined ? { startedAt } : {}),
      ...(patch.error !== undefined
        ? {
            errorMessage: patch.error?.message ?? null,
            // Last: MySQL assigns in order, and every column above is judged
            // against the stored one.
            errorAt,
          }
        : {}),
    }
    const lastFiredAt = date(patch.lastFiredAt ?? null)
    const columns = {
      ...lifecycle,
      ...(patch.lastFiredAt !== undefined ? { lastFiredAt } : {}),
    }
    if (Object.keys(columns).length === 0) return
    const table = 'pikkuListenerStatus'
    await upsert(
      this.db,
      this.db.insertInto(table).values({ name, state: 'stopped', ...columns }),
      ['name'],
      {
        ...columns,
        ...(patch.state !== undefined && startedAt
          ? Object.fromEntries(
              Object.entries(lifecycle).map(([column, value]) => [
                column,
                unlessPast(
                  table,
                  ['startedAt', 'errorAt'],
                  startedAt,
                  column,
                  value
                ),
              ])
            )
          : {}),
        ...(lastFiredAt
          ? {
              lastFiredAt: unlessPast(
                table,
                ['lastFiredAt'],
                lastFiredAt,
                'lastFiredAt',
                lastFiredAt
              ),
            }
          : {}),
      }
    ).execute()
  }

  async listListenerStatuses(): Promise<ListenerStatus[]> {
    if (!(await this.statusReady())) return []
    const rows = await this.db
      .selectFrom('pikkuListenerStatus')
      .selectAll()
      .orderBy('name')
      .execute()
    return rows.map(toListenerStatus)
  }

  async recordMessagingStatus(
    name: string,
    patch: MessagingStatusPatch
  ): Promise<void> {
    if (!(await this.statusReady())) return
    const columns = {
      ...(patch.verifiedAt !== undefined
        ? { verifiedAt: date(patch.verifiedAt) }
        : {}),
      ...(patch.lastMessageAt !== undefined
        ? { lastMessageAt: date(patch.lastMessageAt) }
        : {}),
      ...(patch.rejected !== undefined
        ? {
            rejectedAt: date(patch.rejected?.at ?? null),
            rejectedReason: patch.rejected?.reason ?? null,
          }
        : {}),
    }
    if (Object.keys(columns).length === 0) return
    await upsert(
      this.db,
      this.db.insertInto('pikkuMessagingStatus').values({ name, ...columns }),
      ['name'],
      {
        ...columns,
        ...(columns.verifiedAt
          ? {
              verifiedAt: unlessPast(
                'pikkuMessagingStatus',
                ['verifiedAt'],
                columns.verifiedAt,
                'verifiedAt',
                columns.verifiedAt
              ),
            }
          : {}),
        ...(columns.lastMessageAt
          ? {
              lastMessageAt: unlessPast(
                'pikkuMessagingStatus',
                ['lastMessageAt'],
                columns.lastMessageAt,
                'lastMessageAt',
                columns.lastMessageAt
              ),
            }
          : {}),
      }
    ).execute()
  }

  async listMessagingStatuses(): Promise<MessagingStatus[]> {
    if (!(await this.statusReady())) return []
    const rows = await this.db
      .selectFrom('pikkuMessagingStatus')
      .selectAll()
      .orderBy('name')
      .execute()
    return rows.map(toMessagingStatus)
  }
}
