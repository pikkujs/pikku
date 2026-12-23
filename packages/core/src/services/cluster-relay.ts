import { base64ToBytes, bytesToBase64 } from '../utils/base64.js'

/** A live message from another node. Each consumer owns its payload format. */
export type ClusterListener = (
  topic: string,
  data: string | Uint8Array
) => Promise<void>

/**
 * One optional relay per host. A namespace separates independent consumers.
 * Publish to other nodes only. The caller handles local delivery.
 */
export interface ClusterRelay {
  publish(
    namespace: string,
    topic: string,
    data: string | Uint8Array
  ): Promise<void>
  subscribe(namespace: string, receive: ClusterListener): Promise<() => void>
  stop(): Promise<void>
}

type Unlisten = () => void | Promise<void>

/** Share one broker subscription across all namespaces on a node. */
export abstract class BaseClusterRelay implements ClusterRelay {
  private readonly listeners = new Map<string, ClusterListener>()
  private ready?: Promise<Unlisten>

  protected constructor(
    private readonly instanceId: string = crypto.randomUUID()
  ) {}

  protected abstract listen(
    receive: (payload: string) => void
  ): Promise<Unlisten>
  protected abstract send(payload: string, topic: string): Promise<void>

  async subscribe(namespace: string, receive: ClusterListener) {
    if (this.listeners.has(namespace))
      throw new Error(`Cluster namespace "${namespace}" already has a listener`)
    this.listeners.set(namespace, receive)
    const unsubscribe = () => {
      if (this.listeners.get(namespace) === receive)
        this.listeners.delete(namespace)
    }
    const ready = (this.ready ??= this.listen((raw) => this.receive(raw)))
    try {
      await ready
      return unsubscribe
    } catch (error) {
      if (this.ready === ready) this.ready = undefined
      unsubscribe()
      throw error
    }
  }

  async publish(namespace: string, topic: string, data: string | Uint8Array) {
    const payload = JSON.stringify({
      instanceId: this.instanceId,
      namespace,
      topic,
      isBinary: typeof data !== 'string',
      data: typeof data === 'string' ? data : bytesToBase64(data),
    })
    await this.send(payload, topic)
  }

  private receive(raw: string) {
    try {
      const { instanceId, namespace, topic, isBinary, data } = JSON.parse(raw)
      if (
        instanceId === this.instanceId ||
        typeof instanceId !== 'string' ||
        typeof namespace !== 'string' ||
        typeof topic !== 'string' ||
        typeof isBinary !== 'boolean' ||
        typeof data !== 'string'
      )
        return
      const listener = this.listeners.get(namespace)
      if (listener)
        void listener(topic, isBinary ? base64ToBytes(data) : data).catch(
          () => {}
        )
    } catch {
      // Ignore malformed messages from other publishers on the broker.
    }
  }

  async stop() {
    this.listeners.clear()
    const ready = this.ready
    this.ready = undefined
    if (ready) {
      const unlisten = await ready
      await unlisten()
    }
  }
}
