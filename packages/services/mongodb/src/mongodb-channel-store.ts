import { ChannelStore } from '@pikku/core/channel'
import type { Channel, ChannelResumptionStore } from '@pikku/core/channel'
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
}

interface ChannelSubscriptionDoc {
  channelId: string
  topic: string
}

export class MongoDBChannelStore extends ChannelStore {
  private initialized = false
  private continuations!: Collection<{
    _id: string
    version: string
    payload: string
    expiresAt: Date
  }>
  private channels!: Collection<ChannelDoc>
  private subscriptions!: Collection<ChannelSubscriptionDoc>

  constructor(private db: Db) {
    super()
  }

  public async init(): Promise<void> {
    if (this.initialized) return

    this.continuations = this.db.collection('channel_resumptions')
    await this.continuations.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0 }
    )
    this.channels = this.db.collection<ChannelDoc>('channels')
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

  readonly resumption: ChannelResumptionStore = {
    read: async (id) => {
      const row = await this.continuations.findOne({
        _id: id,
        expiresAt: { $gt: new Date() },
      })
      return row
        ? {
            version: row.version,
            payload: row.payload,
            expiresAt: row.expiresAt.getTime(),
          }
        : undefined
    },
    swap: async (_id, expected, next) => {
      if (!next) {
        if (expected === null) return false
        return (
          (await this.continuations.deleteOne({ _id, version: expected }))
            .deletedCount === 1
        )
      }
      const document = { _id, ...next, expiresAt: new Date(next.expiresAt) }
      if (expected === null) {
        try {
          await this.continuations.insertOne(document)
          return true
        } catch (error) {
          if ((error as { code?: number }).code === 11000) return false
          throw error
        }
      }
      return (
        (
          await this.continuations.replaceOne(
            { _id, version: expected, expiresAt: { $gt: new Date() } },
            document
          )
        ).matchedCount === 1
      )
    },
  }

  public async addChannel({
    channelId,
    channelName,
    openingData,
    traceparent,
  }: Channel): Promise<void> {
    await this.channels.insertOne({
      _id: channelId,
      channelName,
      openingData: openingData || {},
      ...(traceparent ? { traceparent } : {}),
      pikkuUserId: null,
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
    }
  }

  public async setState(channelId: string, state: unknown): Promise<void> {
    await this.channels.updateOne({ _id: channelId }, { $set: { state } })
  }

  public async getState(channelId: string): Promise<unknown | undefined> {
    const row = await this.channels.findOne(
      { _id: channelId },
      { projection: { state: 1 } }
    )
    return row?.state ?? undefined
  }

  public async clearState(channelId: string): Promise<void> {
    await this.channels.updateOne({ _id: channelId }, { $unset: { state: '' } })
  }

  public async close(): Promise<void> {}
}
