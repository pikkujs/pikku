import { parseDurationString } from '../../../time-utils.js'
import type { CoreChannel } from '../channel.types.js'

export const heartbeatTiming = (
  config: CoreChannel<unknown, string>['heartbeat']
) => {
  if (config === false) return
  const values = typeof config === 'object' ? config : {}
  const timeout = parseDurationString(values.timeout ?? '30s')
  const interval = parseDurationString(values.interval ?? '10s')
  if (!(interval > 0 && interval < timeout && timeout <= 2147483647)) {
    throw new Error(
      'Channel heartbeat requires 0 < interval < timeout <= 2147483647ms'
    )
  }
  return { interval, timeout }
}

export type HeartbeatTiming = NonNullable<ReturnType<typeof heartbeatTiming>>

/** Only incoming messages and native pongs extend the channel lifetime. */
export class ChannelHeartbeat {
  private timer?: ReturnType<typeof setTimeout>
  private lastPing = 0
  private lastSeen = Date.now()
  private stopped = false

  constructor(
    private timing: HeartbeatTiming,
    private hooks: {
      ping: () => void
      check?: (deadline: number) => Promise<void>
      close: () => Promise<void>
    }
  ) {}

  get deadline() {
    return this.lastSeen + this.timing.timeout
  }

  start() {
    this.lastSeen = Date.now()
    this.schedule(this.timing.interval)
  }

  received() {
    if (this.stopped || Date.now() >= this.deadline) return false
    this.lastSeen = Date.now()
    return true
  }

  private schedule(delay: number) {
    this.timer = setTimeout(
      () => void this.tick().catch(this.hooks.close),
      Math.max(1, delay)
    )
    this.timer.unref?.()
  }

  private async tick() {
    if (this.stopped) return
    const now = Date.now()
    if (now >= this.deadline) return this.hooks.close()
    const { interval } = this.timing
    if (now - Math.max(this.lastSeen, this.lastPing) >= interval) {
      this.lastPing = now
      this.hooks.ping()
    }
    await this.hooks.check?.(this.deadline)
    if (this.stopped) return
    this.schedule(
      Math.min(
        this.deadline,
        Math.max(this.lastSeen, this.lastPing) + interval,
        now + interval
      ) - Date.now()
    )
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }
}
