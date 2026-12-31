import type { LoroDoc } from 'loro-crdt'

export interface LoroClientOptions {
  doc: LoroDoc
  sync(version: Uint8Array): Promise<Uint8Array>
  update(bytes: Uint8Array): Promise<unknown>
  /** Notify on remote commits and on transport rejoin. */
  subscribe?(refresh: () => void): () => void
  onError?(error: unknown): void
}

export async function wireLoro({
  doc,
  sync,
  update,
  subscribe,
  onError = console.error,
}: LoroClientOptions) {
  let closed = false
  let dirty = false
  let refresh = true
  let pending: Promise<void> | undefined
  let sent = doc.version()

  async function drain() {
    while (!closed && (dirty || refresh)) {
      if (dirty) {
        dirty = false
        const bytes = doc.export({ mode: 'update', from: sent })
        const through = doc.version()
        try {
          await update(bytes)
        } catch (error) {
          dirty = true
          throw error
        }
        sent = through
      } else {
        refresh = false
        const bytes = await sync(doc.version().encode())
        if (closed) return
        if (doc.import(bytes).pending?.size)
          throw new Error('Incomplete document sync')
        if (!dirty) sent = doc.version()
      }
    }
  }

  function flush() {
    if (closed) return Promise.reject(new Error('Document is closed'))
    doc.commit()
    pending ??= Promise.resolve()
      .then(drain)
      .finally(() => {
        pending = undefined
      })
    return pending
  }

  const stop = doc.subscribeLocalUpdates(() => {
    dirty = true
    if (!pending)
      queueMicrotask(() => {
        if (!closed && !pending) void flush().catch(onError)
      })
  })
  const unwatch = subscribe?.(() => {
    refresh = true
    if (!closed && !pending) void flush().catch(onError)
  })
  function close() {
    closed = true
    stop()
    unwatch?.()
  }
  try {
    await flush()
  } catch (error) {
    close()
    throw error
  }
  return {
    doc,
    flush,
    sync: () => {
      refresh = true
      return flush()
    },
    close,
  }
}
