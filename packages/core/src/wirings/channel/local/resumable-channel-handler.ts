import type { Logger } from '../../../services/logger.js'
import type { SessionStore } from '../../../services/session-store.js'
import type { PikkuSessionService } from '../../../services/user-session-service.js'
import type { CoreUserSession } from '../../../types/core.types.js'
import { formatTraceparent } from '../../../trace.js'
import { bindChannelState } from '../channel-state.js'
import type { Channel, ChannelStore } from '../channel-store.js'
import type { BinaryData } from '../channel.types.js'
import { getEventHubDistributor } from '../event-hub/runtime.js'
import { ChannelHandshake } from './channel-handshake.js'
import type { HeartbeatTiming } from './channel-heartbeat.js'
import { channelIdentity, claimChannel } from './claim-channel.js'
import { PikkuLocalChannelHandler } from './local-channel-handler.js'

type Options = {
  store: ChannelStore
  userSession: PikkuSessionService<CoreUserSession>
  sessionStore: SessionStore
  route?: string
  timing: HeartbeatTiming
}

export class ResumableChannelHandler extends PikkuLocalChannelHandler {
  restoreSubscription?: (
    subscription: NonNullable<Channel['subscriptions']>[number]
  ) => Promise<void>
  finalOwner = false
  private login?: string
  private keyHash?: string
  private online = true
  private handshake = new ChannelHandshake(
    (frame) => super.send(frame),
    () => this.close()
  )
  private expiry?: ReturnType<typeof setTimeout>
  private savedDeadline = 0

  constructor(
    id: string,
    name: string,
    data: unknown,
    logger: Logger,
    private options: Options
  ) {
    super(id, name, data, logger, options.timing)
  }

  protected override async checkHeartbeat(deadline: number) {
    if (!this.keyHash) return
    if (!(await this.current())) {
      if (this.online) await this.close()
      return
    }
    await this.saveDeadline(deadline)
  }

  private async saveDeadline(resumeUntil: number) {
    if (resumeUntil <= this.savedDeadline) return
    await this.update({ resumeUntil })
    this.savedDeadline = resumeUntil
  }

  override async open() {
    try {
      await super.open()
      if (!this.online) return
      // knowledge: decisions/internals/channel-user-id-is-persisted-after-onconnect-middleware-runs.md
      this.login = channelIdentity(this.options.userSession.get())
      if (!this.login) return this.handshake.finish()
      if (!(await this.current())) return this.close()
      await this.handshake.begin(this.options.timing.timeout)
    } catch (error) {
      await this.close()
      throw error
    }
  }

  private async current() {
    if (!this.online) return false
    if (!this.login) return true
    const { userSession, sessionStore, store } = this.options
    const session = userSession.get()
    if (!session?.userId || channelIdentity(session) !== this.login)
      return false
    if (
      channelIdentity(
        await sessionStore.get(userSession.getPikkuUserId() ?? session.userId)
      ) !== this.login
    )
      return false
    if (!this.keyHash) return this.online
    const channel = await store.getChannel(this.channelId)
    return this.online && channel.resumeKeyHash === this.keyHash
  }

  private async update(
    changes: Pick<Channel, 'resumeUntil' | 'subscriptions'>
  ) {
    if (
      !this.keyHash ||
      !(await this.options.store.updateChannel!(
        this.channelId,
        this.keyHash,
        changes
      ))
    )
      throw new Error('Channel ownership changed')
  }

  readonly subscriptionsChanged = async () => {
    if (!this.keyHash || !this.online) return
    const subscriptions =
      getEventHubDistributor()?.resumableSubscriptions(this.channelId) ?? []
    await this.update({ subscriptions })
  }

  private readonly negotiate = async (ticket: string) => {
    const { store, userSession, route, timing } = this.options
    if (!this.login || !(await this.current())) return this.close()
    const channel = this.getChannel()
    const claim = await claimChannel(
      store,
      {
        channelId: this.channelId,
        channelName: this.channelName,
        openingData: this.openingData,
        pikkuUserId: userSession.getPikkuUserId() ?? userSession.get()?.userId,
        traceparent: this.trace ? formatTraceparent(this.trace) : undefined,
        resumeUntil: this.heartbeat?.deadline ?? Date.now() + timing.timeout,
      },
      route,
      this.login,
      ticket
    )
    const hub = getEventHubDistributor()
    const initialState = claim.resumed ? undefined : await channel.getState()
    if (!this.online) {
      await store.updateChannel!(claim.id, claim.resumeKeyHash, null)
      return
    }
    this.keyHash = claim.resumeKeyHash
    if (claim.resumed) {
      hub?.detach(this.channelId)
      this.channelId = channel.channelId = claim.id
      const previous = hub?.channelHandler(claim.id)
      if (previous && previous !== this) await previous.getChannel().close()
      const backend = hub?.deliveryFor('local')
      if (hub && backend && this.online)
        hub.attach(this, backend, userSession.get())
    }
    bindChannelState(channel, store, this.keyHash)
    if (!(await this.current())) return this.close()
    if (claim.resumed) {
      for (const saved of claim.subscriptions) {
        if (!this.online) return
        try {
          await this.restoreSubscription?.(saved)
        } catch {
          /* A subscription that fails authorization stays detached. */
        }
      }
      await this.subscriptionsChanged()
    } else if (initialState !== undefined) await channel.setState(initialState)
    if (!this.online) return
    await this.handshake.finish(this.channelId + '.' + claim.secret)
  }

  private async receive<T>(data: unknown, run: () => Promise<T>) {
    if (!this.online) return
    try {
      const kind = await this.handshake.accept(data, this.negotiate)
      if (!kind || !this.online) return
      if (!this.keyHash) return run()
      if (!(await this.current())) {
        await this.close()
        return
      }
      const result = await run()
      if (channelIdentity(this.options.userSession.get()) !== this.login)
        await this.close()
      return result
    } catch (error) {
      await this.close()
      throw error
    }
  }

  override message(data: unknown) {
    return this.receive(data, () => super.message(data))
  }
  override binaryMessage(data: BinaryData) {
    return this.receive(data, () => super.binaryMessage(data))
  }

  override async send(message: unknown, binary?: boolean) {
    if (!this.online) return
    if (this.keyHash && !(await this.current())) return this.close()
    await super.send(message, binary)
  }

  override async sendBinary(data: BinaryData) {
    if (!this.online) return
    if (this.keyHash && !(await this.current())) return this.close()
    await super.sendBinary(data)
  }

  private detach(suspend = false) {
    const hub = getEventHubDistributor()
    if (hub?.channelHandler(this.channelId) === this)
      hub.detach(this.channelId, suspend)
  }

  protected override async onTransportClosed(code?: number) {
    if (!this.online) return
    if (
      !this.keyHash ||
      !this.handshake.complete ||
      code === 1000 ||
      code === 1005 ||
      code === 1008
    )
      return this.close()
    this.online = false
    this.detach(true)
    const deadline = this.heartbeat?.deadline ?? Date.now()
    this.expiry = setTimeout(
      () => void this.close(),
      Math.max(1, deadline - Date.now())
    )
    this.expiry.unref?.()
    await this.saveDeadline(deadline)
  }

  protected override async releaseChannel() {
    this.online = false
    this.detach()
    getEventHubDistributor()?.rooms.detach(this)
    const connected = this.handshake.complete
    this.handshake.cancel()
    clearTimeout(this.expiry)
    this.finalOwner = this.keyHash
      ? await this.options.store.updateChannel!(
          this.channelId,
          this.keyHash,
          null
        )
      : connected
    return this.finalOwner
  }
}
