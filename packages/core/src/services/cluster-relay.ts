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
