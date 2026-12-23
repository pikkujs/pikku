import { LoroDoc, VersionVector, decodeImportBlobMeta } from 'loro-crdt'
export { LoroDoc } from 'loro-crdt'

export interface LoroUpdate {
  version: number
  author: string
  bytes: Uint8Array
  metadata?: string
}

export interface LoroStorage {
  read(
    id: string,
    through?: number
  ): Promise<{
    snapshot?: { version: number; bytes: Uint8Array }
    updates: LoroUpdate[]
  }>
  /** Atomically insert the next version. Return false if another writer won. */
  append(id: string, update: LoroUpdate): Promise<boolean>
  snapshot?(id: string, version: number, bytes: Uint8Array): Promise<void>
}

export interface LoroOptions {
  snapshotEvery?: number
  publish?: (id: string, version: number) => Promise<void>
  onError?: (error: unknown) => void
}

export class LoroService {
  constructor(
    private readonly storage: LoroStorage,
    private readonly options: LoroOptions = {}
  ) {}

  async load(id: string, through?: number) {
    const { snapshot, updates } = await this.storage.read(id, through)
    const doc = new LoroDoc()
    let version = snapshot?.version ?? 0
    if (snapshot) doc.import(snapshot.bytes)
    for (const update of updates) {
      if (
        update.version !== version + 1 ||
        doc.import(update.bytes).pending?.size
      )
        throw new Error('Incomplete document history')
      version = update.version
    }
    if (through !== undefined && version !== through)
      throw new RangeError('Unknown document revision')
    return { id, doc, version, base: doc.version() }
  }

  async sync(id: string, version?: Uint8Array) {
    const { doc } = await this.load(id)
    return doc.export({
      mode: 'update',
      from: version && VersionVector.decode(version),
    })
  }

  async apply(id: string, bytes: Uint8Array, author: string) {
    if (!author || !id || decodeImportBlobMeta(bytes, true).mode !== 'update')
      throw new Error('Expected an attributed Loro update')
    for (let attempt = 0; attempt < 8; attempt++) {
      const current = await this.load(id)
      const before = current.doc.version()
      if (current.doc.import(bytes).pending?.size)
        throw new Error('Missing document dependencies')
      if (current.doc.version().compare(before) === 0) return current.version
      if (await this.commit(id, current, author)) return current.version + 1
    }
    throw new Error('Concurrent document updates. Retry the edit.')
  }

  /** Commit a validated server-side edit only against the revision it was based on. */
  async commit(
    id: string,
    current: { id: string; doc: LoroDoc; version: number; base: VersionVector },
    author: string,
    metadata?: string
  ) {
    if (current.id !== id) throw new Error('Document ID changed')
    if (!id || !author) throw new Error('Document and author are required')
    const { doc, version: base } = current
    const version = base + 1
    const bytes = doc.export({ mode: 'update', from: current.base })
    const every = this.options.snapshotEvery ?? 250
    const snapshot =
      this.storage.snapshot && every > 0 && version % every === 0
        ? doc.export({ mode: 'snapshot' })
        : undefined
    const appended = await this.storage.append(id, {
      version,
      author,
      bytes,
      metadata,
    })
    if (!appended) return false
    const report = this.options.onError ?? console.error
    if (this.storage.snapshot && snapshot) {
      try {
        await this.storage.snapshot(id, version, snapshot)
      } catch (error) {
        report(error)
      }
    }
    try {
      await this.options.publish?.(id, version)
    } catch (error) {
      report(error)
    }
    return true
  }
}
