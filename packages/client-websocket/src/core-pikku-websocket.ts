import { CorePikkuRouteHandler } from './core-pikku-route-handler.js'

const CONTROL = '\u001epikku:'

/**
 * The `CorePikkuWebsocket` class provides a utility for managing websocket connections,
 * handling routes, and managing subscriptions. This class is designed to simplify
 * WebSocket wires with configurable options.
 */
export class CorePikkuWebsocket {
  private resumeKey?: string
  private stopped = false
  private attempt = 0
  private retry?: ReturnType<typeof setTimeout>
  private readonly originalUrl: string
  private protocol?: string
  private routes = new Map<string, CorePikkuRouteHandler>()
  private subscriptions = new Set<(data: unknown) => void>()
  private binarySubscriptions = new Set<(data: ArrayBuffer) => void>()

  /**
   * Constructs a new instance of the `CorePikkuWebsocket` class.
   *
   * @param ws - An instantiated WebSocket instance
   * @param reconnect - Re-open a socket with application-specific transport options such as Node authentication headers.
   *
   * @example
   * // Browser usage
   * const ws = new WebSocket('ws://localhost:3000')
   * const pikkuWS = new CorePikkuWebsocket(ws)
   *
   * @example
   * // Node.js usage with 'ws' package
   * import WebSocket from 'ws'
   * const ws = new WebSocket('ws://localhost:3000')
   * const pikkuWS = new CorePikkuWebsocket(ws)
   */
  constructor(
    protected ws: WebSocket,
    private readonly reconnect?: () => WebSocket
  ) {
    this.originalUrl = ws.url
    this.bind(ws)
  }

  private bind(socket: WebSocket) {
    let phase: 'initial' | 'negotiating' | 'ready' = 'initial'
    this.ws = socket
    socket.binaryType = 'arraybuffer'
    socket.onmessage = (event) => {
      if (this.stopped || socket !== this.ws) return
      const data = event.data
      if (typeof data === 'string' && data.startsWith(CONTROL)) {
        const message = data.slice(CONTROL.length)
        if (message === 'hello' && phase === 'initial') {
          phase = 'negotiating'
          if (socket.url !== this.originalUrl) {
            this.close()
            return
          }
          socket.send(CONTROL + 'open:' + (this.resumeKey ?? ''))
        } else if (phase === 'negotiating' && message.startsWith('ready:')) {
          phase = 'ready'
          this.protocol = socket.protocol || undefined
          this.resumeKey = message.slice(6)
          this.attempt = 0
        } else if (message === 'ping' && phase === 'ready') {
          socket.send(CONTROL + 'pong')
        } else if (phase === 'initial') {
          this.handleMessage(event)
        }
        return
      }
      this.handleMessage(event)
    }
    socket.addEventListener?.('close', (event) => {
      if (
        socket !== this.ws ||
        this.stopped ||
        event.code === 1000 ||
        event.code === 1005 ||
        event.code === 1008
      )
        return
      if (this.resumeKey || this.reconnect) this.scheduleReconnect()
    })
  }

  private scheduleReconnect() {
    const delay = Math.min(5000, 200 * 2 ** this.attempt++)
    this.retry = setTimeout(() => {
      if (this.stopped) return
      try {
        this.bind(
          this.reconnect
            ? this.reconnect()
            : new WebSocket(this.originalUrl, this.protocol)
        )
      } catch {
        this.scheduleReconnect()
      }
    }, delay)
  }

  /** End participation, including a pending reconnect. */
  public close() {
    if (this.stopped) return
    this.stopped = true
    clearTimeout(this.retry)
    if (this.resumeKey && this.ws.readyState === 1)
      this.ws.send(CONTROL + 'leave')
    this.resumeKey = undefined
    this.ws.close(1000)
  }

  public getRoute(route: string | symbol | number): CorePikkuRouteHandler {
    const route2 = route.toString()
    let routeHandler = this.routes.get(route2)
    if (!routeHandler) {
      routeHandler = new CorePikkuRouteHandler(route2, (data) =>
        this.ws.send(data)
      )
      this.routes.set(route2, routeHandler)
    }
    return routeHandler
  }

  public send(data: unknown) {
    this.ws.send(JSON.stringify(data))
  }

  public sendBinary(data: ArrayBuffer | Uint8Array<ArrayBuffer>) {
    this.ws.send(data)
  }

  public onBinaryMessage(callback: (data: ArrayBuffer) => void) {
    this.binarySubscriptions.add(callback)
  }

  public offBinaryMessage(callback?: (data: ArrayBuffer) => void) {
    if (callback) {
      this.binarySubscriptions.delete(callback)
    } else {
      this.binarySubscriptions.clear()
    }
  }

  public onmessage: ((this: WebSocket, ev: MessageEvent) => any) | null = null

  public subscribe(callback: (data: any) => void) {
    this.subscriptions.add(callback)
  }

  public unsubscribe(callback?: (data: any) => void) {
    if (callback) {
      this.subscriptions.delete(callback)
    } else {
      this.subscriptions.clear()
    }
  }

  private handleMessage(event: MessageEvent) {
    if (!event.data) {
      // This occurs because aws seems to be returning
      // a message with no data
      return
    }

    if (event.data instanceof ArrayBuffer) {
      this.binarySubscriptions.forEach((cb) => {
        cb(event.data as ArrayBuffer)
      })
      if (this.onmessage) {
        this.onmessage.call(this.ws, event)
      }
      return
    }

    let parsed = false

    try {
      if (typeof event.data === 'string') {
        const json = JSON.parse(event.data)
        parsed = true
        for (const [type, routeHandler] of this.routes) {
          const route = json[type]
          if (route) {
            routeHandler._handleMessage(json[type], json)
          }
        }
        this.subscriptions.forEach((subscription) => subscription(json))
      }
    } catch {
      // Error parsing means we'll just bubble it to the normal onmessage handler
    }

    if (!parsed) {
      this.subscriptions.forEach((subscription) => subscription(event.data))
    }

    if (this.onmessage) {
      this.onmessage.call(this.ws, event)
    }
  }
}
