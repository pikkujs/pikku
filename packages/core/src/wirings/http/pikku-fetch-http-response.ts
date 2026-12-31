import type { PikkuHTTPResponse } from './http.types.js'
import type { SerializeOptions as CookieSerializeOptions } from 'cookie'
import { stringifySetCookie } from 'cookie'

/** A {@link PikkuHTTPResponse} that collects status, headers, cookies and body in memory, or as a stream for SSE, and converts them to a web `Response` with `toResponse()`. */
export class PikkuFetchHTTPResponse implements PikkuHTTPResponse {
  #statusCode: number = 200
  #headersSent = false
  #headers = new Headers()
  #cookies = new Map<string, { value: string; flags: CookieSerializeOptions }>()

  #body: BodyInit | null = null
  #responseMode: 'stream' | null = null
  #send: ((data: string) => void) | null = null
  #close: (() => void) | null = null
  #heartbeat: (() => void) | null = null
  #cancelStream: (() => void) | null = null
  #onClose: Array<() => void> = []

  public setMode(mode: 'stream') {
    this.#responseMode = 'stream'
    if (mode === 'stream') {
      this.#body = this.createStream()
    }
  }

  public get headersSent(): boolean {
    return this.#headersSent
  }

  public get statusCode(): number {
    return this.#statusCode
  }

  public status(code: number): this {
    this.#statusCode = code
    return this
  }

  public cookie(
    name: string,
    value: string,
    flags: CookieSerializeOptions
  ): this {
    this.#cookies.set(name, { value, flags })
    return this
  }

  public header(name: string, value: string | string[]): this {
    this.#headers.delete(name)
    if (Array.isArray(value)) {
      value.forEach((v) => this.#headers.append(name, v))
    } else {
      this.#headers.set(name, value)
    }
    return this
  }

  public arrayBuffer(data: XMLHttpRequestBodyInit): this {
    if (this.#responseMode === 'stream') {
      this.#send!(data as string)
    } else {
      this.#body = data
      this.header('Content-Type', 'application/octet-stream')
    }
    return this
  }

  public json(data: unknown): this {
    if (this.#responseMode === 'stream') {
      this.#send!(JSON.stringify(data))
    } else {
      this.#body = JSON.stringify(data)
      this.header('Content-Type', 'application/json')
    }
    return this
  }

  public text(content: string): this {
    if (this.#responseMode === 'stream') {
      this.#send!(content)
    } else {
      this.#body = content
      this.header('Content-Type', 'text/plain')
    }
    return this
  }

  public html(content: string): this {
    if (this.#responseMode === 'stream') {
      this.#send!(content)
    } else {
      this.#body = content
      this.header('Content-Type', 'text/html')
    }
    return this
  }

  public send(data: any): this {
    this.#body = data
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
    this.#statusCode = status
    this.header('Location', location)
    return this
  }

  public close(): this {
    if (this.#close) {
      this.#close()
    }
    return this
  }

  public heartbeat(): void {
    this.#heartbeat?.()
  }

  public onClose(callback: () => void): void {
    this.#onClose.push(callback)
  }

  #closed() {
    const callbacks = this.#onClose
    this.#onClose = []
    for (const callback of callbacks) callback()
  }

  public toResponse(args?: Record<string, any>): Response {
    const cookieHeader = Array.from(this.#cookies.entries()).map(
      ([name, { value, flags }]) =>
        stringifySetCookie({ name, value, ...flags }, flags)
    )
    const response = new Response(this.#body, {
      ...args,
      status: this.#statusCode,
      headers: this.#headers,
    })
    for (const cookie of cookieHeader)
      response.headers.append('Set-Cookie', cookie)
    this.#headersSent = true
    return response
  }

  private createStream(): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder()
    return new ReadableStream({
      start: (controller) => {
        let closed = false

        const send = (data: string) => {
          if (closed) return
          const framed = String(data).replace(/\r\n|[\r\n]/g, '\ndata: ')
          controller.enqueue(encoder.encode(`data: ${framed}\n\n`))
        }

        const close = () => {
          if (closed) return
          closed = true
          controller.close()
          this.#closed()
        }

        this.#cancelStream = () => {
          closed = true
          this.#closed()
        }

        this.#send = send
        this.#heartbeat = () => {
          if (closed) return
          controller.enqueue(encoder.encode(':\n\n'))
        }
        this.#close = close

        controller.enqueue(encoder.encode(':\n\n'))
      },
      cancel: () => {
        this.#cancelStream?.()
      },
    })
  }
}
