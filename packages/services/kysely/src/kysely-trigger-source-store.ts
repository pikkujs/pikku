import type {
  DeclaredTriggerSource,
  GatewayStatus,
  GatewayStatusPatch,
  ListenerState,
  ListenerStatus,
  ListenerStatusPatch,
  TriggerSourceResult,
  TriggerSourceRow,
  TriggerSourceStore,
} from '@pikku/core/services'
import type { Kysely, Selectable } from 'kysely'
import type {
  KyselyPikkuDB,
  PikkuGatewayStatusTable,
  PikkuListenerStatusTable,
  PikkuTriggerSourceTable,
} from './kysely-tables.js'
import { requirePikkuSchema } from './schema/index.js'
import { upsert } from './kysely-upsert.js'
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

const toGatewayStatus = (
  row: Selectable<PikkuGatewayStatusTable>
): GatewayStatus => ({
  name: row.name,
  verifiedAt: iso(row.verifiedAt),
  lastMessageAt: iso(row.lastMessageAt),
  rejected: row.rejectedAt
    ? { at: iso(row.rejectedAt)!, reason: row.rejectedReason ?? '' }
    : null,
})

const date = (value: string | null) => (value ? new Date(value) : null)

export class KyselyTriggerSourceStore implements TriggerSourceStore {
  private initialized = false
  /** False until `init` finds the runtime-status tables, so an app that has not migrated yet loses the status and nothing else. */
  private statusTables = false

  constructor(private db: Kysely<KyselyPikkuDB>) {}

  public async init(): Promise<void> {
    if (this.initialized) return
    await requirePikkuSchema(this.db, triggerSourceSchema)
    try {
      await requirePikkuSchema(this.db, runtimeStatusSchema)
      this.statusTables = true
    } catch {
      this.statusTables = false
    }
    this.initialized = true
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
    if (!this.statusTables) return
    const columns = {
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.startedAt !== undefined
        ? { startedAt: date(patch.startedAt) }
        : {}),
      ...(patch.lastFiredAt !== undefined
        ? { lastFiredAt: date(patch.lastFiredAt) }
        : {}),
      ...(patch.error !== undefined
        ? {
            errorAt: date(patch.error?.at ?? null),
            errorMessage: patch.error?.message ?? null,
          }
        : {}),
    }
    if (Object.keys(columns).length === 0) return
    await upsert(
      this.db,
      this.db
        .insertInto('pikkuListenerStatus')
        .values({ name, state: 'stopped', ...columns }),
      ['name'],
      columns
    ).execute()
  }

  async listListenerStatuses(): Promise<ListenerStatus[]> {
    if (!this.statusTables) return []
    const rows = await this.db
      .selectFrom('pikkuListenerStatus')
      .selectAll()
      .orderBy('name')
      .execute()
    return rows.map(toListenerStatus)
  }

  async recordGatewayStatus(
    name: string,
    patch: GatewayStatusPatch
  ): Promise<void> {
    if (!this.statusTables) return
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
      this.db.insertInto('pikkuGatewayStatus').values({ name, ...columns }),
      ['name'],
      columns
    ).execute()
  }

  async listGatewayStatuses(): Promise<GatewayStatus[]> {
    if (!this.statusTables) return []
    const rows = await this.db
      .selectFrom('pikkuGatewayStatus')
      .selectAll()
      .orderBy('name')
      .execute()
    return rows.map(toGatewayStatus)
  }
}
