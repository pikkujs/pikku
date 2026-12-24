import { Cluster, Redis, type RedisOptions } from 'ioredis'
import { RedisCacheService } from './redis-cache-service.js'
import type {
  AIGatewayAttempt,
  AIGatewayCacheService,
  AIGatewayDelivery,
  AtomicStoreService,
  CompiledAtomicFunction,
} from '@pikku/core/services'
import { ServiceUnavailableError } from '@pikku/core/errors'
import {
  createValkeyAtomicStore,
  isMissingFunction,
} from './valkey-atomic-store.js'

type Send = (command: string, args: string[]) => Promise<unknown>

/** A lost host leaves its connections open, so every command needs a deadline. */
const COMMAND_TIMEOUT_MS = 5_000

/** Longer than a failover, so a gateway that starts during one waits it out. */
const CLUSTER_READY_TIMEOUT_MS = 30_000

const connectionOptions: RedisOptions = {
  lazyConnect: true,
  // A lost reply does not mean the operation was lost: never send one again.
  autoResendUnfulfilledCommands: false,
  maxRetriesPerRequest: 0,
  connectTimeout: COMMAND_TIMEOUT_MS,
  commandTimeout: COMMAND_TIMEOUT_MS,
}

/** An ACL may deny INFO. Such a server is used as it is, on its own. */
const isClusterNode = async (redis: Redis) => {
  try {
    return /^cluster_enabled:1\r?$/m.test(await redis.info('cluster'))
  } catch (error) {
    if (/NOPERM/.test(String(error))) return false
    throw error
  }
}

function nodeAddress(url: string) {
  const { hostname, port } = new URL(url)
  return { host: hostname.replace(/^\[|\]$/g, ''), port: Number(port || 6379) }
}

/** The first of `urls` that answers, still connected. */
async function firstReachable(urls: readonly string[], supervised: boolean) {
  let failure: unknown
  for (const url of urls) {
    const redis = new Redis(url, {
      ...connectionOptions,
      // Supervised instances have already passed a health check and may deny INFO.
      enableReadyCheck: !supervised,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    })
    redis.on('error', () => {})
    try {
      await redis.connect()
      return {
        redis,
        url,
        cluster: !supervised && (await isClusterNode(redis)),
      }
    } catch (error) {
      failure = error
      redis.disconnect()
    }
  }
  throw failure ?? new Error('Set at least one Valkey URL for the gateway')
}

export async function openCluster(
  urls: readonly string[],
  url: string,
  readyTimeoutMs = CLUSTER_READY_TIMEOUT_MS
) {
  const { username, password, protocol } = new URL(url)
  const cluster = new Cluster(urls.map(nodeAddress), {
    lazyConnect: true,
    enableOfflineQueue: false,
    retryDelayOnFailover: 0,
    slotsRefreshInterval: 5_000,
    redisOptions: {
      ...connectionOptions,
      ...(username && { username: decodeURIComponent(username) }),
      ...(password && { password: decodeURIComponent(password) }),
      ...(protocol === 'rediss:' && { tls: {} }),
    },
  })
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    // ioredis reconnects when the first ready check fails, but the promise from
    // that connect() then never settles. Only the event reports the recovery.
    await Promise.race([
      cluster.connect(),
      new Promise<void>((resolve) => cluster.once('ready', () => resolve())),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(
          () => reject(new Error('The Valkey cluster did not become ready')),
          readyTimeoutMs
        )
      }),
    ])
    return cluster
  } catch (error) {
    cluster.disconnect()
    throw error
  } finally {
    clearTimeout(deadline)
  }
}

/**
 * Functions are stored per primary and are not reachable through a key, so each
 * one gets its own copy: any of them may come to own the gateway's slot.
 */
function clusterSend(cluster: Cluster): Send {
  return async (command, args) => {
    if (command !== 'FUNCTION') return cluster.call(command, ...args)
    const replies = await Promise.all(
      cluster.nodes('master').map(async (node) => {
        try {
          return await node.call(command, ...args)
        } catch (error) {
          if (args[0] === 'LOAD' && /already exists/.test(String(error))) return
          throw error
        }
      })
    )
    return args[0] === 'LIST'
      ? (replies.find((reply) => Array.isArray(reply) && !reply.length) ??
          replies[0])
      : replies[0]
  }
}

function nodeDurability(reply: unknown): 'standard' | 'strict' {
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

/** Shares a connection across atomic functions and receipt delivery. */
export class RedisAIGatewayCacheService implements AIGatewayCacheService {
  private constructor(
    private readonly send: Send,
    private readonly prefix: string,
    readonly atomicStore: AtomicStoreService,
    /** Sends to every node that may hold the gateway's keys. */
    private readonly sendToAll: (
      command: string,
      args: string[]
    ) => Promise<unknown[]>
  ) {}

  private connection?: Redis | Cluster

  /**
   * Open a dedicated connection. create() instead borrows the caller's transport.
   *
   * Pass several URLs to start while a node is down. A cluster is detected from
   * the node itself. All of a gateway's keys then share one hash slot, which its
   * atomic functions require.
   */
  static async connect(
    url: string | readonly string[],
    operations: readonly CompiledAtomicFunction[],
    prefix: string,
    supervised = false
  ) {
    const urls = typeof url === 'string' ? [url] : url
    const first = await firstReachable(urls, supervised)
    first.redis.disconnect()
    let connection: Redis | Cluster
    if (first.cluster) {
      connection = await openCluster(urls, first.url)
    } else {
      if (urls.length > 1)
        throw new Error(
          'Several gateway Valkey URLs must be nodes of one cluster'
        )
      connection = new Redis(first.url, {
        ...connectionOptions,
        enableReadyCheck: !supervised,
        enableOfflineQueue: false,
      })
    }
    try {
      if (connection instanceof Redis) await connection.connect()
      const cache = await this.build(
        connection instanceof Cluster
          ? clusterSend(connection)
          : (command, args) => connection.call(command, ...args),
        operations,
        prefix,
        connection instanceof Cluster ? connection : undefined
      )
      cache.connection = connection
      return {
        aiGatewayCache: cache,
        assignmentCache: new RedisCacheService(connection, {
          keyPrefix: cache.prefix,
        }),
      }
    } catch (error) {
      connection.disconnect()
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
    return this.build(send, operations, prefix)
  }

  private static async build(
    send: Send,
    operations: readonly CompiledAtomicFunction[],
    prefix: string,
    cluster?: Cluster
  ) {
    if (typeof prefix !== 'string' || !/^[A-Za-z0-9_-]+$/.test(prefix))
      throw new Error(
        'Use a gateway prefix containing only letters, digits, underscores or hyphens'
      )
    const command: Send = async (name, args) => {
      try {
        return await send(name, args)
      } catch (error) {
        // The atomic store reinstalls its functions on this reply.
        if (isMissingFunction(error)) throw error
        throw new ServiceUnavailableError('Gateway cache unavailable')
      }
    }
    const keyPrefix = cluster ? `{${prefix}}` : prefix
    const atomicStore = await createValkeyAtomicStore(
      command,
      operations,
      keyPrefix,
      'receipts'
    )
    return new RedisAIGatewayCacheService(
      command,
      keyPrefix,
      atomicStore,
      async (name, args) =>
        cluster
          ? Promise.all(
              cluster.nodes('all').map((node) => node.call(name, ...args))
            )
          : [await command(name, args)]
    )
  }

  async durability(): Promise<'standard' | 'strict'> {
    const replies = await this.sendToAll('CONFIG', [
      'GET',
      'appendonly',
      'appendfsync',
      'maxmemory-policy',
      'no-appendfsync-on-rewrite',
    ])
    return replies.map(nodeDurability).includes('standard')
      ? 'standard'
      : 'strict'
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
