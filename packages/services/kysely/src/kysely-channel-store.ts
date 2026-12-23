import { ChannelStore } from '@pikku/core/channel'
import type { Channel } from '@pikku/core/channel'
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

  async updateChannel(
    channelId: string,
    expectedKeyHash: string,
    changes: Pick<
      Channel,
      'resumeKeyHash' | 'resumeUntil' | 'subscriptions'
    > | null
  ) {
    if (!changes) {
      const result = await this.db
        .deleteFrom('channels')
        .where('channelId', '=', channelId)
        .where('resumeKeyHash', '=', expectedKeyHash)
        .executeTakeFirst()
      return Number(result.numDeletedRows) === 1
    }
    const { subscriptions, ...fields } = changes
    let query = this.db
      .updateTable('channels')
      .set({
        ...fields,
        ...(subscriptions
          ? { subscriptions: JSON.stringify(subscriptions) }
          : {}),
      })
      .where('channelId', '=', channelId)
      .where('resumeKeyHash', '=', expectedKeyHash)
    if (changes.resumeKeyHash)
      query = query.where('resumeUntil', '>', Date.now())
    return Number((await query.executeTakeFirst()).numUpdatedRows) === 1
  }

  public async addChannel({
    channelId,
    channelName,
    openingData,
    traceparent,
    pikkuUserId,
    resumeKeyHash,
    resumeUntil,
  }: Channel): Promise<void> {
    if (resumeKeyHash && this.sweepAfter <= Date.now()) {
      this.sweepAfter = Date.now() + 60_000
      await this.db
        .deleteFrom('channels')
        .where('resumeUntil', '<', Date.now() - 60_000)
        .execute()
    }
    await this.db
      .insertInto('channels')
      .values({
        channelId,
        pikkuUserId,
        resumeKeyHash,
        resumeUntil,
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
        'resumeKeyHash',
        'resumeUntil',
        'subscriptions',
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
      resumeKeyHash: row.resumeKeyHash ?? undefined,
      resumeUntil:
        row.resumeUntil == null ? undefined : Number(row.resumeUntil),
      subscriptions: parseJson(row.subscriptions),
    }
  }

  public async setState(
    channelId: string,
    state: unknown,
    expectedKeyHash?: string
  ): Promise<void> {
    let query = this.db
      .updateTable('channels')
      .set({ state: state === undefined ? null : JSON.stringify(state) })
      .where('channelId', '=', channelId)
    if (expectedKeyHash !== undefined)
      query = query.where('resumeKeyHash', '=', expectedKeyHash)
    const result = await query.executeTakeFirst()
    if (expectedKeyHash !== undefined && !Number(result.numUpdatedRows))
      throw new Error('Channel ownership changed')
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

  public clearState(channelId: string, expectedKeyHash?: string) {
    return this.setState(channelId, undefined, expectedKeyHash)
  }

  public async close(): Promise<void> {}
}
