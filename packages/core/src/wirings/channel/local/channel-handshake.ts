const prefix = '\u001epikku:'

/** Negotiate once, holding early application frames until the connection is ready. */
export class ChannelHandshake {
  private phase: 'opening' | 'waiting' | 'claiming' | 'ready' | 'closed' =
    'opening'
  private timer?: ReturnType<typeof setTimeout>
  private pending = 0
  private resolveReady!: (ready: boolean) => void
  private ready = new Promise<boolean>((resolve) => {
    this.resolveReady = resolve
  })

  constructor(
    private send: (frame: string) => void | Promise<void>,
    private close: () => Promise<void>
  ) {}

  get complete() {
    return this.phase === 'ready'
  }

  async begin(timeout: number) {
    if (this.phase === 'closed') return
    this.phase = 'waiting'
    this.timer = setTimeout(() => void this.close(), timeout)
    this.timer.unref?.()
    await this.send(prefix + 'hello')
  }

  async finish(ticket?: string) {
    if (this.phase === 'closed') return
    clearTimeout(this.timer)
    this.phase = 'ready'
    if (ticket) await this.send(prefix + 'ready:' + ticket)
    this.resolveReady(true)
  }

  ping() {
    return this.send(prefix + 'ping')
  }

  cancel() {
    clearTimeout(this.timer)
    this.phase = 'closed'
    this.resolveReady(false)
  }

  async accept(data: unknown, negotiate: (ticket: string) => Promise<void>) {
    if (typeof data === 'string' && data.startsWith(prefix)) {
      const frame = data.slice(prefix.length)
      if (
        this.phase === 'waiting' &&
        frame.startsWith('open:') &&
        frame.length < 300
      ) {
        this.phase = 'claiming'
        await negotiate(frame.slice(5))
      } else if (this.complete && frame === 'pong') {
        return 'pong'
      } else {
        await this.close()
      }
      return
    }
    if (!this.complete) {
      if (++this.pending > 16) {
        await this.close()
        return
      }
      if (!(await this.ready)) return
    }
    return 'message'
  }
}
