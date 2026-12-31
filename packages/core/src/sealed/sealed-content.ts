import type {
  BucketKeyArgs,
  ContentFileInfo,
  ContentService,
  ContentVisibility,
  GetDownloadURLArgs,
  GetUploadURLArgs,
  SignContentKeyArgs,
  UploadURLResult,
  WriteFileArgs,
} from '../services/content-service.js'

/**
 * Where a sealed addon sends what it wants done with files. Nobody can own it
 * (RFC 6761), so such a request means something only to the host that runs it.
 */
export const SEALED_CONTENT_ORIGIN = 'https://content.invalid'

/**
 * The `content` of a sealed addon. It has no store of its own: each call is a
 * request to its host, `<origin>/<method>?args=<json>`, a GET when it only
 * reads. The host decides which folder that is, and how much fits in it.
 */
export class SealedContentService implements ContentService {
  signContentKey({
    dateLessThan,
    dateGreaterThan,
    ...args
  }: SignContentKeyArgs): Promise<string> {
    return this.json('GET', 'signContentKey', {
      ...args,
      dateLessThan: dateLessThan.toISOString(),
      dateGreaterThan: dateGreaterThan?.toISOString(),
    })
  }

  getUploadURL(args: GetUploadURLArgs): Promise<UploadURLResult> {
    return this.json('POST', 'getUploadURL', args)
  }

  getDownloadURL(args: GetDownloadURLArgs): Promise<string> {
    return this.json('GET', 'getDownloadURL', args)
  }

  async writeFile({ stream, ...args }: WriteFileArgs): Promise<boolean> {
    const chunks: Uint8Array[] = []
    for await (const chunk of stream as AsyncIterable<Uint8Array | string>) {
      chunks.push(
        typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
      )
    }
    return this.json(
      'POST',
      'writeFile',
      args,
      await new Blob(chunks as BlobPart[]).arrayBuffer()
    )
  }

  async readFile(args: BucketKeyArgs): Promise<ReadableStream> {
    return (await this.ask('GET', 'readFile', args)).body!
  }

  async readFileAsBuffer(
    args: BucketKeyArgs
  ): ReturnType<ContentService['readFileAsBuffer']> {
    const response = await this.ask('GET', 'readFile', args)
    if (typeof Buffer === 'undefined')
      throw new Error('There is no Buffer here. Use readFile instead.')
    return Buffer.from(await response.arrayBuffer())
  }

  deleteFile(args: BucketKeyArgs): Promise<boolean> {
    return this.json('POST', 'deleteFile', args)
  }

  deleteByPrefix(
    bucket: string,
    prefix: string,
    visibility?: ContentVisibility
  ): Promise<number> {
    return this.json('POST', 'deleteByPrefix', { bucket, prefix, visibility })
  }

  listFilesByPrefix(
    bucket: string,
    prefix: string,
    visibility?: ContentVisibility
  ): Promise<string[]> {
    return this.json('GET', 'listFilesByPrefix', { bucket, prefix, visibility })
  }

  listFileInfoByPrefix(
    bucket: string,
    prefix: string,
    visibility?: ContentVisibility
  ): Promise<ContentFileInfo[]> {
    return this.json('GET', 'listFileInfoByPrefix', {
      bucket,
      prefix,
      visibility,
    })
  }

  async signURL(): Promise<string> {
    throw new Error('signURL is not allowed in a sealed addon')
  }

  async copyFile(): Promise<boolean> {
    throw new Error('copyFile is not allowed in a sealed addon')
  }

  private async json<Result>(
    method: 'GET' | 'POST',
    name: string,
    args: object,
    body?: ArrayBuffer
  ): Promise<Result> {
    return (await this.ask(method, name, args, body)).json() as Promise<Result>
  }

  private async ask(
    method: 'GET' | 'POST',
    name: string,
    args: object,
    body?: ArrayBuffer
  ): Promise<Response> {
    const url = new URL(name, SEALED_CONTENT_ORIGIN)
    url.searchParams.set('args', JSON.stringify(args))
    const response = await fetch(url, { method, body })
    if (!response.ok) throw new Error(`The host refused content.${name}`)
    return response
  }
}
