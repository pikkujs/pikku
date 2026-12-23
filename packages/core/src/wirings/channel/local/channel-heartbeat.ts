import { parseDurationString } from '../../../time-utils.js'
import type { CoreChannel } from '../channel.types.js'

export const resumeTiming = (
  config: CoreChannel<unknown, string>['resume']
) => {
  const values = typeof config === 'object' ? config : {}
  const timeout = parseDurationString(values.timeout ?? '30s')
  const heartbeat = parseDurationString(values.heartbeat ?? '10s')
  if (!(heartbeat > 0 && heartbeat < timeout && timeout <= 2147483647)) {
    throw new Error(
      'Channel resume requires 0 < heartbeat < timeout <= 2147483647ms'
    )
  }
  return { heartbeat, timeout }
}

/** Count only received frames. Sending a ping never extends the deadline. */
export class ChannelHeartbeat {
  private timer?: ReturnType<typeof setTimeout>
  private lastPing = 0
  private lastSeen = Date.now()
  private persisted = this.lastSeen
  private stopped = false
  private lastWrite = 0

  constructor(
    private timing: ReturnType<typeof resumeTiming>,
    private hooks: {
      ping: () => Promise<void> | void
      check: () => Promise<boolean>
      save: (until: number) => Promise<void>
      close: () => Promise<void>
    }
  ) {}

  get deadline() {
    return this.lastSeen + this.timing.timeout
  }

  start() {
    this.lastSeen = Date.now()
    this.persisted = this.lastSeen
    this.schedule(this.timing.heartbeat)
  }

  received() {
    if (this.stopped || Date.now() >= this.deadline) return false
    this.lastSeen = Date.now()
    return true
  }

  private schedule(delay: number) {
    if (this.stopped) return
    this.timer = setTimeout(
      () => void this.tick().catch(this.hooks.close),
      Math.max(1, delay)
    )
    this.timer.unref?.()
  }

  private async flush() {
    if (this.lastSeen <= this.persisted) return
    this.persisted = this.lastSeen
    await this.hooks.save(this.deadline)
  }

  private async tick() {
    if (this.stopped) return
    if (Date.now() >= this.deadline) return this.hooks.close()
    const active = await this.hooks.check()
    if (this.stopped) return
    if (!active || Date.now() >= this.deadline) return this.hooks.close()
    const { heartbeat } = this.timing
    if (Date.now() - this.lastWrite >= heartbeat) {
      this.lastWrite = Date.now()
      await this.flush()
    }
    if (this.stopped) return
    const now = Date.now()
    if (now - Math.max(this.lastSeen, this.lastPing) >= heartbeat) {
      this.lastPing = now
      await this.hooks.ping()
    }
    this.schedule(
      Math.min(
        this.deadline - now,
        this.lastWrite + heartbeat - now,
        Math.max(this.lastSeen, this.lastPing) + heartbeat - now
      )
    )
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }

  async suspend() {
    this.stop()
    this.timer = setTimeout(
      () => void this.hooks.close(),
      Math.max(1, this.deadline - Date.now())
    )
    this.timer.unref?.()
    await this.flush()
  }
}
