import { ChannelStore } from '@pikku/core/channel'
import type { Channel } from '@pikku/core/channel'
import { Redis, type RedisOptions } from 'ioredis'

/**
 * Redis-based implementation of ChannelStore
 *
 * Stores channel state in Redis with configurable key prefix.
 *
 * @example
 * ```typescript
 * const redis = new Redis({ host: 'localhost', port: 6379 })
 * const store = new RedisChannelStore(redis, 'myapp')
 * ```
 */
export class RedisChannelStore extends ChannelStore {
  private redis: Redis
  private keyPrefix: string
  private ownsConnection: boolean

  /**
   * @param connectionOrConfig - ioredis Redis instance or RedisOptions config
   * @param keyPrefix - Redis key prefix (default: 'pikku')
   */
  constructor(
    connectionOrConfig: Redis | RedisOptions | string,
    keyPrefix = 'pikku'
  ) {
    super()
    this.keyPrefix = keyPrefix

    // Check if it's a Redis instance or config options
    if (connectionOrConfig instanceof Redis) {
      this.redis = connectionOrConfig
      this.ownsConnection = false
    } else if (typeof connectionOrConfig === 'string') {
      // It's a connection string
      this.redis = new Redis(connectionOrConfig)
      this.ownsConnection = true
    } else {
      // It's a config object
      this.redis = new Redis(connectionOrConfig)
      this.ownsConnection = true
    }
  }

  /**
   * Initialize the store (no-op for Redis, always ready)
   */
  public async init(): Promise<void> {
    // Redis doesn't require schema initialization
    // Just verify connection works
    await this.redis.ping()
  }

  private channelKey(channelId: string): string {
    return `${this.keyPrefix}:channel:${channelId}`
  }

  async updateChannel(
    id: string,
    expectedKeyHash: string,
    changes: Pick<
      Channel,
      'resumeKeyHash' | 'resumeUntil' | 'subscriptions'
    > | null
  ) {
    const result = await this.redis.eval(
      `
      if redis.call('HGET',KEYS[1],'resumeKeyHash') ~= ARGV[1] then return 0 end
      if ARGV[2] == 'delete' then return redis.call('DEL',KEYS[1]) end
      if ARGV[3] ~= '' then
        if tonumber(redis.call('HGET',KEYS[1],'resumeUntil') or '0') <= tonumber(ARGV[6]) then return 0 end
        redis.call('HSET',KEYS[1],'resumeKeyHash',ARGV[3])
      end
      if ARGV[4] ~= '' then
        redis.call('HSET',KEYS[1],'resumeUntil',ARGV[4])
        redis.call('PEXPIREAT',KEYS[1],tonumber(ARGV[4])+60000)
      end
      if ARGV[5] ~= '' then redis.call('HSET',KEYS[1],'subscriptions',ARGV[5]) end
      return 1
    `,
      1,
      this.channelKey(id),
      expectedKeyHash,
      changes ? 'update' : 'delete',
      changes?.resumeKeyHash ?? '',
      changes?.resumeUntil ?? '',
      changes?.subscriptions ? JSON.stringify(changes.subscriptions) : '',
      Date.now()
    )
    return result === 1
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
    const key = this.channelKey(channelId)

    await this.redis.hmset(
      key,
      'channelId',
      channelId,
      'channelName',
      channelName,
      'openingData',
      JSON.stringify(openingData || {}),
      'createdAt',
      Date.now().toString(),
      ...(traceparent ? ['traceparent', traceparent] : []),
      ...(pikkuUserId ? ['pikkuUserId', pikkuUserId] : []),
      ...(resumeKeyHash ? ['resumeKeyHash', resumeKeyHash] : []),
      ...(resumeUntil !== undefined ? ['resumeUntil', String(resumeUntil)] : [])
    )
    if (resumeUntil !== undefined)
      await this.redis.pexpireat(key, resumeUntil + 60_000)
  }

  public async removeChannels(channelIds: string[]): Promise<void> {
    if (channelIds.length === 0) {
      return
    }

    const pipeline = this.redis.pipeline()

    for (const channelId of channelIds) {
      const key = this.channelKey(channelId)
      pipeline.del(key)
      // Also remove from subscriptions
      pipeline.del(`${this.keyPrefix}:subs:${channelId}`)
    }

    await pipeline.exec()
  }

  public async setPikkuUserId(
    channelId: string,
    pikkuUserId: string | null
  ): Promise<void> {
    const key = this.channelKey(channelId)

    if (pikkuUserId) {
      await this.redis.hset(key, 'pikkuUserId', pikkuUserId)
    } else {
      await this.redis.hdel(key, 'pikkuUserId')
    }
  }

  public async getChannel(
    channelId: string
  ): Promise<Channel & { pikkuUserId?: string }> {
    const key = this.channelKey(channelId)
    const data = await this.redis.hgetall(key)

    if (!data.channelId) {
      throw new Error(`Channel not found: ${channelId}`)
    }

    return {
      channelId: data.channelId!,
      channelName: data.channelName!,
      openingData: data.openingData ? JSON.parse(data.openingData) : {},
      traceparent: data.traceparent || undefined,
      pikkuUserId: data.pikkuUserId || undefined,
      resumeKeyHash: data.resumeKeyHash,
      resumeUntil: data.resumeUntil ? Number(data.resumeUntil) : undefined,
      subscriptions: data.subscriptions
        ? JSON.parse(data.subscriptions)
        : undefined,
    }
  }

  public async setState(
    channelId: string,
    state: unknown,
    expectedKeyHash?: string
  ): Promise<void> {
    const key = this.channelKey(channelId)
    if (expectedKeyHash === undefined) {
      if (state === undefined) await this.redis.hdel(key, 'state')
      else await this.redis.hset(key, 'state', JSON.stringify(state))
      return
    }
    const result = await this.redis.eval(
      `
      if redis.call('HGET',KEYS[1],'resumeKeyHash') ~= ARGV[1] then return 0 end
      if ARGV[2] == '' then redis.call('HDEL',KEYS[1],'state')
      else redis.call('HSET',KEYS[1],'state',ARGV[2]) end
      return 1
    `,
      1,
      key,
      expectedKeyHash,
      state === undefined ? '' : JSON.stringify(state)
    )
    if (result !== 1) throw new Error('Channel ownership changed')
  }

  public async getState(channelId: string): Promise<unknown | undefined> {
    const key = this.channelKey(channelId)
    const raw = await this.redis.hget(key, 'state')
    if (!raw) return undefined
    try {
      const parsed = JSON.parse(raw)
      return parsed ?? undefined
    } catch {
      return undefined
    }
  }

  public clearState(channelId: string, expectedKeyHash?: string) {
    return this.setState(channelId, undefined, expectedKeyHash)
  }

  /**
   * Close the Redis connection if owned by this store
   */
  public async close(): Promise<void> {
    if (this.ownsConnection) {
      await this.redis.quit()
    }
  }
}
