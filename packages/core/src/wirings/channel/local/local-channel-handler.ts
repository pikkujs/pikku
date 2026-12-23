import { getEventHubDistributor } from '../event-hub/runtime.js'
import { LocalResumption } from './resumption.js'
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
  private closeTransport?: () => void
  private sendCallback?: (message: Out, isBinary?: boolean) => void
  private sendBinaryCallback?: (data: BinaryData) => void
  private logger?: Logger

  /** @internal */
  async transportClosed(code?: number) {
    this.closeTransport = undefined
    this.sendCallback = undefined
    this.sendBinaryCallback = undefined
    const resumption = LocalResumption.forHandler(this)
    if (resumption) return resumption.disconnected(code)
    getEventHubDistributor()?.detach(this.channelId)
    await this.close()
  }

  constructor(
    channelId: string,
    channelName: string,
    openingData: OpeningData,
    logger?: Logger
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
  // oxlint-disable-next-line typescript/no-misused-promises
  public async open(): Promise<void> {
    this.getChannel().state = 'open'
    const resumption = LocalResumption.forHandler(this)
    if (resumption) return resumption.start()
    if (this.openCallBack) {
      await this.openCallBack()
    }
  }

  public registerOnMessage(callback: (data: any) => Promise<unknown>): void {
    this.onMessageCallback = callback
  }

  public async message(data: unknown): Promise<unknown> {
    const resumption = LocalResumption.forHandler(this)
    if (resumption)
      return resumption.receive(data, async () =>
        this.onMessageCallback?.(data)
      )
    return this.onMessageCallback?.(data)
  }

  public registerOnBinaryMessage(
    callback: (
      data: BinaryData
    ) => Promise<BinaryData | void> | BinaryData | void
  ): void {
    this.onBinaryMessageCallback = callback
  }

  public async binaryMessage(data: BinaryData): Promise<BinaryData | void> {
    const resumption = LocalResumption.forHandler(this)
    if (resumption)
      return resumption.receive(data, async () =>
        this.onBinaryMessageCallback?.(data)
      )
    return this.onBinaryMessageCallback?.(data)
  }

  /** @internal The transport may already be gone when a suspended channel finally closes. */
  registerTransportClose(callback: () => void) {
    this.closeTransport = callback
  }

  public registerOnClose(callback: () => Promise<void> | void): void {
    this.closeCallbacks.push(callback)
  }

  public async close(): Promise<void> {
    if (this.getChannel().state === 'closed') {
      return
    }
    const resumption = LocalResumption.forHandler(this)
    if (resumption) {
      this.getChannel().state = 'closed'
      try {
        await resumption.finish()
      } catch (error) {
        this.logger?.error('Channel cleanup failed', error)
      }
    }
    if (!resumption || resumption.finalOwner) await super.close()
    const results = await Promise.allSettled(
      [
        ...this.closeCallbacks,
        ...(this.closeTransport ? [this.closeTransport] : []),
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

  public send(message: Out, isBinary?: boolean): void {
    if (!this.sendCallback) {
      throw new Error('No send callback registered')
    }
    return this.sendCallback?.(message, isBinary)
  }

  public registerOnSendBinary(send: (data: BinaryData) => void) {
    this.sendBinaryCallback = send
  }

  public sendBinary(data: BinaryData): void {
    if (!this.sendBinaryCallback) {
      throw new Error('No sendBinary callback registered')
    }
    this.sendBinaryCallback(data)
  }
}
