import { Redis } from 'ioredis'
import { RedisCacheService } from './redis-cache-service.js'
import type {
  AIGatewayAttempt,
  AIGatewayCacheService,
  AIGatewayDelivery,
  AtomicStoreService,
  CompiledAtomicFunction,
} from '@pikku/core/services'
import { ServiceUnavailableError } from '@pikku/core/errors'
import { createValkeyAtomicStore } from './valkey-atomic-store.js'

type Send = (command: string, args: string[]) => Promise<unknown>

/** Shares a connection across atomic functions and receipt delivery. */
export class RedisAIGatewayCacheService implements AIGatewayCacheService {
  private constructor(
    private readonly send: Send,
    private readonly prefix: string,
    readonly atomicStore: AtomicStoreService
  ) {}

  private connection?: Redis

  /** Open a dedicated connection. create() instead borrows the caller's transport. */
  static async connect(
    url: string,
    operations: readonly CompiledAtomicFunction[],
    prefix: string,
    supervised = false
  ) {
    const redis = new Redis(url, {
      lazyConnect: true,
      // Supervised instances have already passed a health check and may deny INFO.
      enableReadyCheck: !supervised,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      maxRetriesPerRequest: 0,
    })
    try {
      await redis.connect()
      const cache = await this.create(
        (command, args) => redis.call(command, ...args),
        operations,
        prefix
      )
      cache.connection = redis
      return {
        aiGatewayCache: cache,
        assignmentCache: new RedisCacheService(redis, { keyPrefix: prefix }),
      }
    } catch (error) {
      redis.disconnect()
      throw error
    }
  }

  stop() {
    this.connection?.disconnect()
    this.connection = undefined
  }

  /** Replicas share a prefix. Independent gateways on the same database must use distinct prefixes. */
  static async create(
    send: Send,
    operations: readonly CompiledAtomicFunction[],
    prefix: string
  ) {
    if (typeof prefix !== 'string' || !/^[A-Za-z0-9_-]+$/.test(prefix))
      throw new Error(
        'Use a gateway prefix containing only letters, digits, underscores or hyphens'
      )
    const command: Send = async (name, args) => {
      try {
        return await send(name, args)
      } catch {
        throw new ServiceUnavailableError('Gateway cache unavailable')
      }
    }
    const atomicStore = await createValkeyAtomicStore(
      command,
      operations,
      prefix,
      'receipts'
    )
    return new RedisAIGatewayCacheService(command, prefix, atomicStore)
  }

  async durability(): Promise<'standard' | 'strict'> {
    const reply = await this.send('CONFIG', [
      'GET',
      'appendonly',
      'appendfsync',
      'maxmemory-policy',
      'no-appendfsync-on-rewrite',
    ])
    const fields: Record<string, string> = {}
    if (Array.isArray(reply)) {
      for (let i = 0; i < reply.length; i += 2) fields[reply[i]] = reply[i + 1]
    } else {
      Object.assign(fields, reply)
    }
    if (
      fields.appendonly !== 'yes' ||
      fields['no-appendfsync-on-rewrite'] !== 'no' ||
      fields['maxmemory-policy'] !== 'noeviction' ||
      !['always', 'everysec'].includes(fields.appendfsync ?? '')
    ) {
      throw new Error(
        'Billing requires Valkey AOF, noeviction and a supported fsync policy'
      )
    }
    return fields.appendfsync === 'always' ? 'strict' : 'standard'
  }

  async pending(ids: readonly string[]): Promise<AIGatewayAttempt[]> {
    if (!ids.length) return []
    const payloads = (await this.send('HMGET', [
      this.prefix + ':pending',
      ...ids,
    ])) as (string | null)[]
    const attempts: AIGatewayAttempt[] = []
    for (const [index, raw] of payloads.entries()) {
      if (raw === null) continue
      const attempt: AIGatewayAttempt = JSON.parse(raw)
      if (attempt.id !== ids[index])
        throw new ServiceUnavailableError('Invalid pending attempt')
      attempts.push(attempt)
    }
    return attempts
  }

  async receipts(limit: number): Promise<AIGatewayDelivery[]> {
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new RangeError('Invalid receipt limit')
    const entries = (await this.send('XRANGE', [
      this.prefix + ':receipts',
      '-',
      '+',
      'COUNT',
      String(limit),
    ])) as [string, [string, string]][]
    return entries.map(([cursor, [field, payload]]) => {
      const { id } = JSON.parse(payload)
      if (field !== 'receipt' || typeof id !== 'string')
        throw new ServiceUnavailableError('Invalid gateway receipt')
      return { cursor, id, payload }
    })
  }

  async acknowledge(cursors: readonly string[]) {
    if (cursors.length)
      await this.send('XDEL', [this.prefix + ':receipts', ...cursors])
  }
}
