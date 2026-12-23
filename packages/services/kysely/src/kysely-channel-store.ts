import { ChannelStore } from '@pikku/core/channel'
import type { Channel, ChannelResumptionStore } from '@pikku/core/channel'
import type { Kysely } from 'kysely'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { parseJson } from './kysely-json.js'
import { requirePikkuSchema } from './schema/index.js'
import { channelSchema } from './schema/channel.schema.js'

export class KyselyChannelStore extends ChannelStore {
  private initialized = false

  constructor(private db: Kysely<KyselyPikkuDB>) {
    super()
  }

  public async init(): Promise<void> {
    if (this.initialized) return
    await requirePikkuSchema(this.db, channelSchema)
    this.initialized = true
  }

  private sweepAfter = 0

  readonly resumption: ChannelResumptionStore = {
    read: async (id) => {
      const row = await this.db
        .selectFrom('channelResumptions')
        .select(['version', 'payload', 'expiresAt'])
        .where('channelId', '=', id)
        .where('expiresAt', '>', Date.now())
        .executeTakeFirst()
      return (
        row && {
          ...row,
          payload:
            typeof row.payload === 'string'
              ? row.payload
              : JSON.stringify(row.payload),
          expiresAt: Number(row.expiresAt),
        }
      )
    },
    swap: async (channelId, expected, next) => {
      const now = Date.now()
      if (expected === null) {
        if (!next) return false
        if (this.sweepAfter <= now) {
          this.sweepAfter = now + 60_000
          await this.db
            .deleteFrom('channelResumptions')
            .where('expiresAt', '<=', now)
            .execute()
        }
        try {
          await this.db
            .insertInto('channelResumptions')
            .values({ channelId, ...next })
            .execute()
          return true
        } catch (error) {
          if (await this.resumption.read(channelId)) return false
          throw error
        }
      }
      if (!next) {
        const result = await this.db
          .deleteFrom('channelResumptions')
          .where('channelId', '=', channelId)
          .where('version', '=', expected)
          .executeTakeFirst()
        return Number(result.numDeletedRows) === 1
      }
      const result = await this.db
        .updateTable('channelResumptions')
        .set(next)
        .where('channelId', '=', channelId)
        .where('version', '=', expected)
        .where('expiresAt', '>', now)
        .executeTakeFirst()
      return Number(result.numUpdatedRows) === 1
    },
  }

  public async addChannel({
    channelId,
    channelName,
    openingData,
    traceparent,
  }: Channel): Promise<void> {
    await this.db
      .insertInto('channels')
      .values({
        channelId: channelId,
        channelName: channelName,
        openingData: JSON.stringify(openingData || {}),
        traceparent: traceparent ?? null,
      })
      .execute()
  }

  public async removeChannels(channelIds: string[]): Promise<void> {
    if (channelIds.length === 0) {
      return
    }

    await this.db
      .deleteFrom('channels')
      .where('channelId', 'in', channelIds)
      .execute()
  }

  public async setPikkuUserId(
    channelId: string,
    pikkuUserId: string | null
  ): Promise<void> {
    await this.db
      .updateTable('channels')
      .set({ pikkuUserId })
      .where('channelId', '=', channelId)
      .execute()
  }

  public async getChannel(
    channelId: string
  ): Promise<Channel & { pikkuUserId?: string }> {
    const row = await this.db
      .selectFrom('channels')
      .select([
        'channelId',
        'channelName',
        'openingData',
        'traceparent',
        'pikkuUserId',
      ])
      .where('channelId', '=', channelId)
      .executeTakeFirst()

    if (!row) {
      throw new Error(`Channel not found: ${channelId}`)
    }

    return {
      channelId: row.channelId,
      channelName: row.channelName,
      openingData: parseJson(row.openingData) ?? {},
      traceparent: row.traceparent ?? undefined,
      pikkuUserId: row.pikkuUserId ?? undefined,
    }
  }

  public async setState(channelId: string, state: unknown): Promise<void> {
    await this.db
      .updateTable('channels')
      .set({ state: JSON.stringify(state ?? null) })
      .where('channelId', '=', channelId)
      .execute()
  }

  public async getState(channelId: string): Promise<unknown | undefined> {
    const row = await this.db
      .selectFrom('channels')
      .select(['state'])
      .where('channelId', '=', channelId)
      .executeTakeFirst()
    if (!row || !row.state) return undefined
    return parseJson(row.state) ?? undefined
  }

  public async clearState(channelId: string): Promise<void> {
    await this.db
      .updateTable('channels')
      .set({ state: null })
      .where('channelId', '=', channelId)
      .execute()
  }

  public async close(): Promise<void> {}
}
