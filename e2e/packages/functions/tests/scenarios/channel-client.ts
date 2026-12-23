import WebSocket from 'ws'
import { pollUntil } from '#pikku/scenario'
import { PikkuWebSocket } from '#pikku/sdk/api/exposed/pikku-websocket.gen.js'

export function socketUrl(apiUrl: string, route: string) {
  return new URL(route, apiUrl.replace(/^http/, 'ws'))
}

// A socket is local to the runner. Only the observations go through step history.
export class EditorClient {
  readonly headers: Record<string, string> = {
    'x-user-id': crypto.randomUUID(),
    'x-session-id': crypto.randomUUID(),
    'x-updates': 'allow',
  }
  socket!: WebSocket
  readonly client: PikkuWebSocket<'editor'>
  readonly actions
  private readonly original: WebSocket
  observed = 0
  pings = 0
  ticket?: string
  private replies: {
    action?: string
    channelId?: string
    value?: number
    observed?: boolean
    error?: string
  }[] = []

  constructor(
    apiUrl: string,
    path = '/editor',
    stableLogin = true,
    headers?: Record<string, string>
  ) {
    Object.assign(this.headers, headers)
    if (!stableLogin) delete this.headers['x-session-id']
    const dial = () => {
      const socket = new WebSocket(socketUrl(apiUrl, path), {
        headers: this.headers,
      })
      this.socket = socket
      // A retry can reach the old port while the replacement is still starting.
      socket.on('error', () => {})
      socket.on('ping', () => this.pings++)
      socket.on('message', (data) => {
        const ready = '\u001epikku:ready:'
        if (!Buffer.isBuffer(data)) return
        const frame = data.toString('utf8')
        if (frame.startsWith(ready)) this.ticket = frame.slice(ready.length)
      })
      return socket as unknown as globalThis.WebSocket
    }
    this.client = new PikkuWebSocket<'editor'>(dial(), dial)
    this.original = this.socket
    this.actions = this.client.getRoute('action')
    this.client.subscribe((reply: (typeof this.replies)[number]) => {
      if (reply.observed) this.observed++
      else this.replies.push(reply)
    })
  }

  async connected(reconnect = false) {
    const previous = reconnect ? this.original : undefined
    const open = await pollUntil(
      () =>
        this.socket !== previous && this.socket.readyState === WebSocket.OPEN
          ? true
          : undefined,
      { intervalMs: 20, timeoutMs: 25000 }
    )
    if (!open) throw new Error('Editor socket did not open')
  }

  async reply(action: string) {
    const reply = await pollUntil(() => this.replies.shift(), {
      intervalMs: 10,
      timeoutMs: 3500,
    })
    if (reply?.action !== action)
      throw new Error('Expected ' + action + ', got ' + JSON.stringify(reply))
    return reply
  }

  async publish() {
    const before = this.observed
    this.actions.send('publish', {})
    await this.reply('publish')
    return this.observed - before
  }
}

const editors = new Map<string, EditorClient>()
export function openEditor(
  runId: string,
  apiUrl: string,
  path?: string,
  stableLogin?: boolean
) {
  const editor = new EditorClient(apiUrl, path, stableLogin)
  editors.set(runId, editor)
  return editor
}

export function editorFor(runId: string) {
  const editor = editors.get(runId)
  if (!editor) throw new Error('Open the editor first')
  return editor
}

export async function closeEditor(
  _services: unknown,
  _input: unknown,
  { scenario }: { scenario: { runId: string } }
) {
  editors.get(scenario.runId)?.client.close()
  editors.delete(scenario.runId)
}
