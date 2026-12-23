import type { ClusterListener, ClusterRelay } from '@pikku/core/services'
import {
  PgEventHubRelay,
  type PgEventHubRelayOptions,
  type PgNotifyClient,
} from './pg-eventhub-relay.js'

/** One LISTEN connection per node. Use a distinct channel per deployment. */
export class PgClusterRelay implements ClusterRelay {
  private readonly transport: PgEventHubRelay
  private readonly listeners = new Map<string, ClusterListener>()
  private ready?: Promise<void>

  constructor(
    connection: string | PgNotifyClient,
    options: PgEventHubRelayOptions = {}
  ) {
    this.transport = new PgEventHubRelay(connection, {
      ...options,
      channel: options.channel ?? 'pikku_cluster',
    })
  }

  private start() {
    this.ready ??= this.transport.start(async ({ topic: key, data }) => {
      let address: unknown
      try {
        address = JSON.parse(key)
      } catch {
        return
      }
      if (!Array.isArray(address) || address.length !== 2) return
      const [namespace, topic] = address
      if (typeof namespace !== 'string' || typeof topic !== 'string') return
      if (typeof data !== 'string' && !(data instanceof Uint8Array)) return
      await this.listeners.get(namespace)?.(topic, data)
    })
    return this.ready
  }

  async subscribe(namespace: string, receive: ClusterListener) {
    if (this.listeners.has(namespace))
      throw new Error(`Cluster namespace "${namespace}" already has a listener`)
    this.listeners.set(namespace, receive)
    const unsubscribe = () => {
      if (this.listeners.get(namespace) === receive)
        this.listeners.delete(namespace)
    }
    try {
      await this.start()
      return unsubscribe
    } catch (error) {
      unsubscribe()
      throw error
    }
  }

  async publish(namespace: string, topic: string, data: string | Uint8Array) {
    await this.start()
    await this.transport.forward({
      topic: JSON.stringify([namespace, topic]),
      data,
      isBinary: typeof data !== 'string',
      serialized: () => {
        if (typeof data !== 'string')
          throw new TypeError('Binary cluster message')
        return data
      },
    })
  }

  async stop() {
    this.listeners.clear()
    await this.transport.stop()
    this.ready = undefined
  }
}
