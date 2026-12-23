import {
  keepLeaseAlive,
  type Lease,
  type LeaseService,
  type LeaseRenewal,
} from '../../../services/lease-service.js'

type Held = {
  lease: Lease
  renewal?: LeaseRenewal
  expiry?: ReturnType<typeof setTimeout>
}
export type LockUpdate = {
  key: string
  channelId: string
  token: number
  expiresAt?: number
}

export class MemberLeases {
  private readonly held = new Map<string, Held>()
  private connected = true
  private closed?: Promise<void>

  constructor(
    private readonly service: LeaseService,
    private readonly topic: string,
    private readonly channelId: string,
    private readonly ttl: number,
    private readonly publish: (update: LockUpdate) => Promise<void>
  ) {}

  private view(key: string, lease: Lease) {
    return {
      key,
      channelId: this.channelId,
      token: lease.token,
      expiresAt: lease.expiresAt.getTime(),
    }
  }

  snapshot() {
    return Array.from(this.held, ([key, item]) =>
      this.view(key, item.lease)
    ).filter((lock) => lock.expiresAt > Date.now())
  }

  async assertOwnership(key: string) {
    const item = this.held.get(key)
    if (item && this.connected) {
      const live = await this.service.get(item.lease.key)
      if (
        live?.holder === this.channelId &&
        live.token === item.lease.token &&
        this.held.get(key) === item &&
        this.connected
      )
        return live.token
    }
    throw new Error('Room lock required')
  }

  async acquire(key: string) {
    if (!this.connected) throw new Error('Membership ended')
    const lease = await this.service.acquire(
      this.topic + '/' + JSON.stringify(key),
      this.channelId,
      this.ttl
    )
    if (!lease) return null
    if (!this.connected) {
      await this.service.release(lease)
      throw new Error('Membership ended')
    }
    const previous = this.held.get(key)
    if (previous?.lease.token === lease.token && previous.renewal)
      previous.lease = lease
    else {
      if (previous) {
        clearTimeout(previous.expiry)
        void previous.renewal?.stop()
      }
      const item = { lease }
      this.held.set(key, item)
      this.renew(key, item)
    }
    const lock = this.view(key, lease)
    await this.publish(lock)
    return lock
  }

  private async refresh(key: string, item: Held) {
    if (!this.connected || this.held.get(key) !== item) return false
    const lease = await this.service.refresh(item.lease, this.ttl)
    if (!lease || this.held.get(key) !== item) return false
    item.lease = lease
    await this.publish(this.view(key, lease))
    return true
  }

  private renew(key: string, item: Held) {
    const renewal = keepLeaseAlive(item.lease.key, this.ttl, () =>
      this.refresh(key, item)
    )
    item.renewal = renewal
    renewal.signal.addEventListener(
      'abort',
      () => {
        if (item.renewal === renewal) void this.expire(key, item)
      },
      { once: true }
    )
  }

  private async expire(key: string, item: Held) {
    if (this.held.get(key) !== item) return
    this.held.delete(key)
    clearTimeout(item.expiry)
    await this.publish({
      key,
      channelId: this.channelId,
      token: item.lease.token,
    })
  }

  async release(key: string, token: number) {
    const item = this.held.get(key)
    if (!item || item.lease.token !== token) return
    const renewal = item.renewal
    item.renewal = undefined
    await renewal?.stop()
    try {
      await this.service.release(item.lease)
    } catch (error) {
      this.scheduleExpiry(key, item)
      throw error
    }
    await this.expire(key, item)
  }

  private scheduleExpiry(key: string, item: Held) {
    clearTimeout(item.expiry)
    item.expiry = setTimeout(
      () => void this.expire(key, item),
      Math.max(0, item.lease.expiresAt.getTime() - Date.now())
    )
    item.expiry.unref?.()
  }

  async suspend() {
    this.connected = false
    await Promise.all(
      Array.from(this.held, async ([key, item]) => {
        const renewal = item.renewal
        item.renewal = undefined
        await renewal?.stop()
        if (this.connected || this.held.get(key) !== item) return
        this.scheduleExpiry(key, item)
      })
    )
  }

  async resume() {
    if (this.connected || this.closed) return
    this.connected = true
    await Promise.all(
      Array.from(this.held, async ([key, item]) => {
        clearTimeout(item.expiry)
        if (!(await this.refresh(key, item))) return this.expire(key, item)
        if (this.connected && this.held.get(key) === item) this.renew(key, item)
      })
    )
  }

  close() {
    this.connected = false
    return (this.closed ??= Promise.all(
      Array.from(this.held, ([key, item]) =>
        this.release(key, item.lease.token)
      )
    ).then(() => {}))
  }
}
