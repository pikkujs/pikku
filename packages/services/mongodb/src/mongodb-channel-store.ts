import { ChannelStore } from '@pikku/core/channel'
import type { Channel } from '@pikku/core/channel'
import type { Db, Collection } from 'mongodb'

interface ChannelDoc {
  _id: string
  channelName: string
  createdAt: Date
  openingData: any
  traceparent?: string
  pikkuUserId: string | null
  state?: unknown
  lastWire: Date
  resumeKeyHash?: string
  resumeUntil?: Date
  subscriptions?: Channel['subscriptions']
}

interface ChannelSubscriptionDoc {
  channelId: string
  topic: string
}

export class MongoDBChannelStore extends ChannelStore {
  private initialized = false
  private channels!: Collection<ChannelDoc>
  private subscriptions!: Collection<ChannelSubscriptionDoc>

  constructor(private db: Db) {
    super()
  }

  public async init(): Promise<void> {
    if (this.initialized) return

    this.channels = this.db.collection<ChannelDoc>('channels')
    await this.channels.createIndex(
      { resumeUntil: 1 },
      { expireAfterSeconds: 60 }
    )
    this.subscriptions = this.db.collection<ChannelSubscriptionDoc>(
      'channel_subscriptions'
    )

    await this.subscriptions.createIndex(
      { channelId: 1, topic: 1 },
      { unique: true }
    )
    await this.subscriptions.createIndex({ topic: 1 })

    this.initialized = true
  }

  async updateChannel(
    _id: string,
    expectedKeyHash: string,
    changes: Pick<
      Channel,
      'resumeKeyHash' | 'resumeUntil' | 'subscriptions'
    > | null
  ) {
    const owner = { _id, resumeKeyHash: expectedKeyHash }
    if (!changes)
      return (await this.channels.deleteOne(owner)).deletedCount === 1
    const { resumeUntil, ...fields } = changes
    const filter = changes.resumeKeyHash
      ? { ...owner, resumeUntil: { $gt: new Date() } }
      : owner
    const result = await this.channels.updateOne(filter, {
      $set: {
        ...fields,
        ...(resumeUntil !== undefined
          ? { resumeUntil: new Date(resumeUntil) }
          : {}),
      },
    })
    return result.matchedCount === 1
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
    await this.channels.insertOne({
      _id: channelId,
      channelName,
      openingData: openingData || {},
      ...(traceparent ? { traceparent } : {}),
      pikkuUserId: pikkuUserId ?? null,
      ...(resumeKeyHash ? { resumeKeyHash } : {}),
      ...(resumeUntil !== undefined
        ? { resumeUntil: new Date(resumeUntil) }
        : {}),
      createdAt: new Date(),
      lastWire: new Date(),
    })
  }

  public async removeChannels(channelIds: string[]): Promise<void> {
    if (channelIds.length === 0) return

    await this.channels.deleteMany({ _id: { $in: channelIds } })
    await this.subscriptions.deleteMany({ channelId: { $in: channelIds } })
  }

  public async setPikkuUserId(
    channelId: string,
    pikkuUserId: string | null
  ): Promise<void> {
    await this.channels.updateOne({ _id: channelId }, { $set: { pikkuUserId } })
  }

  public async getChannel(
    channelId: string
  ): Promise<Channel & { pikkuUserId?: string }> {
    const row = await this.channels.findOne({ _id: channelId })

    if (!row) {
      throw new Error(`Channel not found: ${channelId}`)
    }

    return {
      channelId: row._id,
      channelName: row.channelName,
      openingData: row.openingData ?? {},
      traceparent: row.traceparent,
      pikkuUserId: row.pikkuUserId ?? undefined,
      resumeKeyHash: row.resumeKeyHash,
      resumeUntil: row.resumeUntil?.getTime(),
      subscriptions: row.subscriptions,
    }
  }

  public async setState(
    channelId: string,
    state: unknown,
    expectedKeyHash?: string
  ): Promise<void> {
    const result = await this.channels.updateOne(
      {
        _id: channelId,
        ...(expectedKeyHash !== undefined
          ? { resumeKeyHash: expectedKeyHash }
          : {}),
      },
      state === undefined ? { $unset: { state: '' } } : { $set: { state } }
    )
    if (expectedKeyHash !== undefined && !result.matchedCount)
      throw new Error('Channel ownership changed')
  }

  public async getState(channelId: string): Promise<unknown | undefined> {
    const row = await this.channels.findOne(
      { _id: channelId },
      { projection: { state: 1 } }
    )
    return row?.state ?? undefined
  }

  public clearState(channelId: string, expectedKeyHash?: string) {
    return this.setState(channelId, undefined, expectedKeyHash)
  }

  public async close(): Promise<void> {}
}
