import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Logger } from './logger.js'

/**
 * Scratch files for one unit of work. Each instance owns a private directory
 * beneath the configured root. Use trusted, relative file keys and obtain
 * paths for external processors with `getTempFileAbsolutePath`. Finish all
 * reads and external processing before calling `cleanup`.
 */
export class TemporaryFileInstance {
  private directory?: Promise<string>
  private readonly pending = new Set<Promise<unknown>>()
  private readonly shutdown = new AbortController()
  private removing?: Promise<void>

  constructor(
    private logger: Logger,
    private tempDir: string
  ) {
    this.tempDir = resolve(tempDir)
  }

  private async createDirectory(): Promise<string> {
    await mkdir(this.tempDir, { recursive: true })
    return mkdtemp(join(this.tempDir, 'pikku-'))
  }

  private async withPath<T>(
    key: string,
    run: (path: string) => Promise<T>
  ): Promise<T> {
    if (this.shutdown.signal.aborted) {
      throw new Error('Temporary file instance is closed')
    }
    if (
      isAbsolute(key) ||
      key.split(/[\\/]/).some((part) => !part || part === '.' || part === '..')
    ) {
      throw new Error(
        'Expected a relative file key without empty or dot segments'
      )
    }
    this.directory ??= this.createDirectory().catch((error) => {
      this.directory = undefined
      throw error
    })
    const task = this.directory.then((dir) => run(join(dir, key)))
    this.pending.add(task)
    try {
      return await task
    } finally {
      this.pending.delete(task)
    }
  }

  public getFile(key: string): ReadableStream | NodeJS.ReadableStream {
    return Readable.from(this.readFile(key), { objectMode: false })
  }

  private async *readFile(key: string) {
    const path = await this.withPath(key, async (path) => path)
    yield* createReadStream(path, { signal: this.shutdown.signal })
  }

  public async writeFile(
    key: string,
    stream: ReadableStream | NodeJS.ReadableStream
  ): Promise<void> {
    await this.withPath(key, async (path) => {
      const parent = dirname(path)
      await mkdir(parent, { recursive: true })
      const staging = await mkdtemp(join(parent, '.write-'))
      try {
        const part = join(staging, 'data')
        // A pipeline cannot abort a web stream whose read never settles.
        const input =
          stream instanceof ReadableStream
            ? Readable.fromWeb(stream as never)
            : stream
        await pipeline(input, createWriteStream(part), {
          signal: this.shutdown.signal,
        })
        await rename(part, path)
        this.logger.debug(`Wrote file: ${path}`)
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
    })
  }

  public async deleteFile(key: string): Promise<void> {
    await this.withPath(key, async (path) => {
      await rm(path)
      this.logger.debug(`Deleted file ${path}`)
    })
  }

  public async hasFile(key: string): Promise<boolean> {
    if (this.shutdown.signal.aborted) return false
    return this.withPath(key, async (path) => {
      try {
        return (await stat(path)).isFile()
      } catch (error) {
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        )
          return false
        throw error
      }
    })
  }

  public async getTempFileAbsolutePath(key: string): Promise<string> {
    return this.withPath(key, async (path) => {
      await mkdir(dirname(path), { recursive: true })
      return path
    })
  }

  /**
   * Ends the instance, cancels unfinished writes and removes all its files.
   * May be called again, including after a filesystem error during removal.
   */
  public async cleanup() {
    this.shutdown.abort()
    this.removing ??= this.removeDirectory().finally(() => {
      this.removing = undefined
    })
    await this.removing
  }

  private async removeDirectory() {
    await Promise.allSettled(this.pending)
    if (!this.directory) return
    const dir = await this.directory
    await rm(dir, { recursive: true, force: true })
    this.directory = undefined
  }
}

/**
 * Creates a {@link TemporaryFileInstance} per unit of work, all under one
 * temporary directory.
 */
export class TemporaryFileService {
  constructor(
    private logger: Logger,
    private tempDir: string
  ) {
    this.tempDir = resolve(tempDir)
  }

  public createInstance() {
    return new TemporaryFileInstance(this.logger, this.tempDir)
  }
}
