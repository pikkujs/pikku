import { ChannelHeartbeat, type HeartbeatTiming } from './channel-heartbeat.js'
import { getEventHubDistributor } from '../event-hub/runtime.js'
import type { Logger } from '../../../services/logger.js'
import type { BinaryData } from '../channel.types.js'
import { PikkuAbstractChannelHandler } from '../pikku-abstract-channel-handler.js'

/** The {@link PikkuChannelHandler} for runtimes that hold the socket in-process (Node WebSocket servers, uWS, Bun). The runtime registers callbacks for sending, opening, messages and closing. */
export class PikkuLocalChannelHandler<
  OpeningData = unknown,
  Out = unknown,
> extends PikkuAbstractChannelHandler<OpeningData, Out> {
  private onMessageCallback?: (message: unknown) => unknown
  private onBinaryMessageCallback?: (
    data: BinaryData
  ) => Promise<BinaryData | void> | BinaryData | void
  private openCallBack?: () => Promise<void> | void
  private closeCallbacks: (() => Promise<void> | void)[] = []
  private closeTransport?: (code: number) => void
  private sendCallback?: (message: Out, isBinary?: boolean) => void
  private sendBinaryCallback?: (data: BinaryData) => void
  private logger?: Logger
  protected heartbeat?: ChannelHeartbeat

  /** @internal Register a native WebSocket control frame sender before open. */
  registerPing(ping: () => void) {
    if (!this.timing) return
    this.heartbeat = new ChannelHeartbeat(this.timing, {
      ping,
      close: () => this.closeWithCode(1011),
      check: this.checkHeartbeat?.bind(this),
    })
  }

  protected checkHeartbeat?(deadline: number): Promise<void>

  /** @internal Native pong frames never enter the application message handler. */
  pong() {
    this.received()
  }

  private received() {
    if (this.getChannel().state === 'closed') return false
    if (!this.heartbeat || this.heartbeat.received()) return true
    void this.closeWithCode(1011)
    return false
  }

  /** @internal */
  async transportClosed(code?: number) {
    this.heartbeat?.stop()
    this.closeTransport = undefined
    this.sendCallback = undefined
    this.sendBinaryCallback = undefined
    await this.onTransportClosed(code)
  }

  protected async onTransportClosed(_code?: number) {
    getEventHubDistributor()?.detach(this.channelId)
    await this.close()
  }

  constructor(
    channelId: string,
    channelName: string,
    openingData: OpeningData,
    logger?: Logger,
    private timing?: HeartbeatTiming
  ) {
    super(channelId, channelName, openingData)
    this.logger = logger
  }

  public registerOnOpen(callback: () => Promise<void> | void): void {
    this.openCallBack = callback
  }

  // The base class declares `open(): void`; this override is intentionally
  // async (callers already await it). Widening the exported base signature is
  // a public API change, so the rule is suppressed for this one override.
  // eslint-disable-next-line typescript/no-misused-promises
  public async open(): Promise<void> {
    this.getChannel().state = 'open'
    this.heartbeat?.start()
    if (this.openCallBack) {
      await this.openCallBack()
    }
  }

  public registerOnMessage(callback: (data: any) => Promise<unknown>): void {
    this.onMessageCallback = callback
  }

  public async message(data: unknown): Promise<unknown> {
    if (this.received()) return this.onMessageCallback?.(data)
  }

  public registerOnBinaryMessage(
    callback: (
      data: BinaryData
    ) => Promise<BinaryData | void> | BinaryData | void
  ): void {
    this.onBinaryMessageCallback = callback
  }

  public async binaryMessage(data: BinaryData): Promise<BinaryData | void> {
    if (this.received()) return this.onBinaryMessageCallback?.(data)
  }

  /** @internal The transport may already be gone when a suspended channel finally closes. */
  registerTransportClose(callback: (code: number) => void) {
    this.closeTransport = callback
  }

  public registerOnClose(callback: () => Promise<void> | void): void {
    this.closeCallbacks.push(callback)
  }

  protected releaseChannel(): boolean | Promise<boolean> {
    return true
  }

  public close(): Promise<void> {
    return this.closeWithCode(1000)
  }

  protected async closeWithCode(code: number): Promise<void> {
    if (this.getChannel().state === 'closed') {
      return
    }
    this.getChannel().state = 'closed'
    this.heartbeat?.stop()
    try {
      if (await this.releaseChannel()) await super.close()
    } catch (error) {
      this.logger?.error('Channel cleanup failed', error)
    }
    const results = await Promise.allSettled(
      [
        ...this.closeCallbacks,
        ...(this.closeTransport ? [() => this.closeTransport?.(code)] : []),
      ].map(async (cb) => cb())
    )
    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger?.error('Error in channel close callback:', result.reason)
      }
    }
  }

  public registerOnSend(send: (message: Out) => void) {
    this.sendCallback = send
  }

  public send(message: Out, isBinary?: boolean): Promise<void> | void {
    if (!this.sendCallback) {
      throw new Error('No send callback registered')
    }
    return this.sendCallback?.(message, isBinary)
  }

  public registerOnSendBinary(send: (data: BinaryData) => void) {
    this.sendBinaryCallback = send
  }

  public sendBinary(data: BinaryData): Promise<void> | void {
    if (!this.sendBinaryCallback) {
      throw new Error('No sendBinary callback registered')
    }
    this.sendBinaryCallback(data)
  }
}
