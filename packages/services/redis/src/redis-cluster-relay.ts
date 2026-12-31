import { BaseClusterRelay } from '@pikku/core/services'
import { Redis, type RedisOptions } from 'ioredis'

export interface RedisClusterRelayOptions {
  channel?: string
  instanceId?: string
}

/** Use the host's Redis client for publishing and a dedicated duplicate for Pub/Sub. */
export class RedisClusterRelay extends BaseClusterRelay {
  private readonly channel: string
  private readonly redis: Redis
  private readonly ownsRedis: boolean

  constructor(
    connection: Redis | RedisOptions | string,
    options: RedisClusterRelayOptions = {}
  ) {
    super(options.instanceId)
    if (typeof connection !== 'string' && 'duplicate' in connection) {
      this.redis = connection
      this.ownsRedis = false
    } else {
      this.redis =
        typeof connection === 'string'
          ? new Redis(connection)
          : new Redis(connection)
      this.ownsRedis = true
    }
    this.channel = options.channel ?? 'pikku_cluster'
  }

  protected async listen(receive: (payload: string) => void) {
    const subscriber = this.redis.duplicate()
    const onMessage = (channel: string, payload: string) => {
      if (channel === this.channel) receive(payload)
    }
    const close = () => {
      subscriber.off('message', onMessage)
      subscriber.disconnect()
    }
    subscriber.on('message', onMessage)
    try {
      await subscriber.subscribe(this.channel)
      return close
    } catch (error) {
      close()
      throw error
    }
  }

  override async stop() {
    try {
      await super.stop()
    } finally {
      if (this.ownsRedis) this.redis.disconnect()
    }
  }

  protected async send(payload: string) {
    await this.redis.publish(this.channel, payload)
  }
}
