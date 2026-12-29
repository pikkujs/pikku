import type { Response as ExpressResponse } from 'express'
import type { PikkuHTTPResponse } from '@pikku/core/http'
import { stringifySetCookie, type SerializeOptions } from 'cookie'

export class ExpressPikkuHTTPResponse implements PikkuHTTPResponse {
  #statusCode: number = 200
  #headers: [string, string][] = []
  #body: string | Buffer | ArrayBuffer | undefined
  #ended = false
  #streaming = false
  #headersFlushed = false
  #answered = false

  constructor(private res: ExpressResponse) {}

  public get statusCode(): number {
    return this.#statusCode
  }

  /**
   * Whether Pikku wrote a response. Headers alone do not count: a request Pikku
   * does not handle can pass through middleware that sets some.
   */
  public get answered(): boolean {
    return this.#answered
  }

  public status(code: number): this {
    this.#answered = true
    this.#statusCode = code
    return this
  }

  public header(name: string, value: string | string[]): this {
    if (Array.isArray(value)) {
      for (const v of value) {
        this.#headers.push([name, v])
      }
    } else {
      this.#headers.push([name, value])
    }
    return this
  }

  public cookie(
    name: string,
    value: string | null,
    options: SerializeOptions
  ): this {
    this.#headers.push([
      'Set-Cookie',
      stringifySetCookie({ name, value: value ?? '', ...options }, options),
    ])
    return this
  }

  public json(data: unknown): this {
    this.#answered = true
    this.#body = JSON.stringify(data)
    this.header('Content-Type', 'application/json')
    return this
  }

  public send(data: any): this {
    this.#answered = true
    this.#body = data
    return this
  }

  public arrayBuffer(data: any): this {
    this.#answered = true
    if (this.#streaming) {
      this.#flushHeadersOnce()
      const text = typeof data === 'string' ? data : JSON.stringify(data)
      this.res.write(`data: ${text.replace(/\r\n|[\r\n]/g, '\ndata: ')}\n\n`)
      return this
    }
    this.#body = data
    this.header('Content-Type', 'application/octet-stream')
    return this
  }

  public redirect(location: string, status: number = 302): this {
    if (
      !location.startsWith('/') &&
      !location.startsWith('https://') &&
      !location.startsWith('http://')
    ) {
      throw new Error(
        'Invalid redirect location: must be a relative path or absolute URL'
      )
    }
    this.#answered = true
    this.#statusCode = status
    this.header('Location', location)
    return this
  }

  public close(): void {
    this.#answered = true
    this.flush()
    if (!this.#ended) {
      this.#ended = true
      this.res.end()
    }
  }

  /** Calls `callback` once when the client goes away or the response ends, so a stream can stop feeding it. */
  public onClose(callback: () => void): void {
    let called = false
    this.res.on('close', () => {
      if (called) return
      called = true
      callback()
    })
  }

  /** An SSE comment frame: keeps an idle stream open and is ignored by the client. */
  public heartbeat(): void {
    if (!this.#streaming || this.#ended) return
    this.#flushHeadersOnce()
    this.res.write(':\n\n')
  }

  public setMode(_mode: 'stream'): void {
    this.#answered = true
    this.#streaming = true
  }

  public get isStreaming(): boolean {
    return this.#streaming
  }

  #flushHeadersOnce(): void {
    if (this.#headersFlushed) return
    this.#headersFlushed = true
    this.res.status(this.#statusCode)
    for (const [name, value] of this.#headers) {
      this.res.append(name, value)
    }
    this.res.flushHeaders()
  }

  public flush(): void {
    if (this.#ended) return
    if (this.#streaming) {
      this.#flushHeadersOnce()
      return
    }
    this.#ended = true
    this.res.status(this.#statusCode)
    for (const [name, value] of this.#headers) {
      this.res.append(name, value)
    }
    if (this.#body != null) {
      this.res.send(this.#body)
    } else {
      this.res.end()
    }
  }
}
