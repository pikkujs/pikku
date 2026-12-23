import type { ChannelResumptionStore } from '../channel-store.js'
import { getEventHubDistributor } from '../event-hub/runtime.js'
import type { PikkuLocalChannelHandler } from './local-channel-handler.js'
import { Continuation, digest, type Subscription } from './resume-store.js'

const CONTROL = '\u001epikku:'
const owners = new WeakMap<
  ChannelResumptionStore,
  Map<string, PikkuLocalChannelHandler>
>()
type Options = {
  store: ChannelResumptionStore
  heartbeat: number
  timeout: number
  binding: string
  initialize: () => Promise<void>
  restore: (subscription: Subscription) => Promise<void>
  authorized: () => boolean
  onError: (error: unknown) => void
}

export class LocalResumption {
  private static readonly sessions = new WeakMap<object, LocalResumption>()
  static forHandler(handler: object) {
    return this.sessions.get(handler)
  }
  finalOwner = false
  private timer?: ReturnType<typeof setTimeout>
  private link?: Continuation
  private lastActivity = Date.now()
  private lastPing = 0
  private lastWrite = 0
  private active = false
  private ended = false
  private negotiating = false
  private online = true
  private pending = 0
  private resolveReady!: (ready: boolean) => void
  private ready = new Promise<boolean>((resolve) => {
    this.resolveReady = resolve
  })
  readonly subscriptionsChanged = async () => {
    if (!this.link || !this.online || this.ended) return
    const subscriptions =
      getEventHubDistributor()?.resumableSubscriptions(this.link.id) ?? []
    await this.link.save({ subscriptions })
  }

  constructor(
    private handler: PikkuLocalChannelHandler,
    private options: Options
  ) {
    LocalResumption.sessions.set(handler, this)
  }

  private schedule(delay: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(
      () => void this.tick().catch((error) => this.fail(error)),
      Math.max(1, delay)
    )
    this.timer.unref?.()
  }

  start() {
    this.lastActivity = Date.now()
    this.schedule(this.options.timeout)
    this.handler.send(CONTROL + 'hello')
  }

  private async tick() {
    if (this.ended) return
    const { timeout, heartbeat } = this.options
    const now = Date.now()
    const remaining = this.lastActivity + timeout - now
    if (remaining <= 0) return this.handler.close()
    if (!this.active || !this.online || !this.link) {
      this.schedule(remaining)
      return
    }
    await this.flushActivity(now)
    if (this.ended || !this.online) return
    if (now - Math.max(this.lastActivity, this.lastPing) >= heartbeat) {
      this.lastPing = now
      this.handler.send(CONTROL + 'ping')
    }
    // A pong can arrive just after this tick. Wake in time to flush it even
    // when the next ping has moved out because of other traffic.
    const nextWrite = this.lastWrite + heartbeat
    const flushAt = nextWrite > now ? nextWrite : now + heartbeat
    const pingAt = Math.max(this.lastActivity, this.lastPing) + heartbeat
    this.schedule(Math.min(remaining, flushAt - now, pingAt - now))
  }

  private async flushActivity(now: number) {
    const link = this.link
    if (
      !link ||
      this.lastActivity <= link.saved.lastHeartbeat ||
      now - this.lastWrite < this.options.heartbeat
    )
      return
    this.lastWrite = now
    await link.save({ lastHeartbeat: this.lastActivity })
  }

  private async handshake(key: string) {
    const { store, binding, timeout, heartbeat, initialize, restore } =
      this.options
    const channel = this.handler.getChannel()
    const ticket = await Continuation.open(
      store,
      this.handler.channelId,
      timeout,
      await digest(binding),
      key
    )
    const { link } = ticket
    if (this.ended || !this.online) {
      await link.remove()
      return
    }
    this.link = link
    const hub = getEventHubDistributor()
    let channels = owners.get(store)
    if (!channels) {
      channels = new Map()
      owners.set(store, channels)
    }
    const old = channels.get(link.id)
    channels.set(link.id, this.handler)
    if (ticket.resumed) {
      this.detach()
      if (old && old !== this.handler) await old.close()
      if (this.ended) return
      this.handler.channelId = channel.channelId = link.id
      const backend = hub?.deliveryFor('local')
      if (hub && backend) hub.attach(this.handler, backend, undefined)
    }
    await initialize()
    if (this.ended) return
    if (!this.options.authorized())
      throw new Error('Channel authorization changed')
    if (ticket.resumed) {
      await channel.setState(link.saved.state)
      for (const subscription of link.saved.subscriptions) {
        try {
          await restore(subscription)
        } catch {
          // A revoked subscription has no place on the new transport.
        }
      }
    }
    const originalSet = channel.setState.bind(channel)
    const originalClear = channel.clearState.bind(channel)
    channel.setState = async (state) => {
      await link.save({ state })
      await originalSet(state)
    }
    channel.clearState = async () => {
      await link.save({ state: undefined })
      await originalClear()
    }
    const subscriptions = hub?.resumableSubscriptions(link.id) ?? []
    await link.save({
      state: await channel.getState(),
      subscriptions,
      lastHeartbeat: Date.now(),
    })
    if (this.ended || !this.online) return
    this.active = true
    this.lastActivity = link.saved.lastHeartbeat
    this.lastWrite = this.lastActivity
    this.handler.send(CONTROL + 'ready:' + ticket.key)
    this.resolveReady(true)
    this.schedule(heartbeat)
  }

  async receive<T>(
    data: unknown,
    run: () => Promise<T>
  ): Promise<T | undefined> {
    if (this.ended || !this.online) return
    try {
      if (typeof data === 'string' && data.startsWith(CONTROL)) {
        const frame = data.slice(CONTROL.length)
        if (
          frame.startsWith('open:') &&
          !this.negotiating &&
          frame.length < 300
        ) {
          this.negotiating = true
          await this.handshake(frame.slice(5))
          return
        }
        if (frame === 'leave') {
          await this.handler.close()
          return
        }
        if (frame !== 'pong' || !this.active)
          throw new Error('Invalid channel control frame')
      }
      if (!this.active) {
        if (++this.pending > 16)
          throw new Error('Too many frames before channel handshake')
        if (!(await this.ready)) return
      }
      const link = this.link
      if (this.ended || !this.online || !link) return
      if (
        !this.options.authorized() ||
        Date.now() - this.lastActivity >= this.options.timeout ||
        !(await link.current())
      ) {
        await this.handler.close()
        return
      }
      this.lastActivity = Date.now()
      await this.flushActivity(this.lastActivity)
      if (this.ended || !this.online) return
      if (data === CONTROL + 'pong') return
      const result = await run()
      if (!this.options.authorized()) {
        await this.handler.close()
        return
      }
      if (!this.online || this.ended) return
      return result
    } catch (error) {
      await this.fail(error)
      return
    }
  }

  private async fail(error: unknown) {
    this.options.onError(error)
    await this.handler.close()
  }

  private detach() {
    const hub = getEventHubDistributor()
    if (hub?.channelHandler(this.handler.channelId) === this.handler)
      hub.detach(this.handler.channelId)
  }

  async disconnected(code?: number) {
    if (this.ended) return
    if (!this.active || code === 1000 || code === 1005)
      return this.handler.close()
    this.online = false
    this.detach()
    this.schedule(this.lastActivity + this.options.timeout - Date.now())
    // Preserve the last partial heartbeat interval on a detected transport loss.
    if (this.link && this.lastActivity > this.link.saved.lastHeartbeat) {
      try {
        await this.link.save({ lastHeartbeat: this.lastActivity })
      } catch (error) {
        await this.fail(error)
      }
    }
  }

  async finish() {
    this.ended = true
    this.online = false
    this.resolveReady(false)
    this.detach()
    clearTimeout(this.timer)
    if (!this.link) return
    const channels = owners.get(this.options.store)
    if (channels?.get(this.link.id) !== this.handler) return
    channels.delete(this.link.id)
    this.finalOwner = await this.link.remove()
  }
}
