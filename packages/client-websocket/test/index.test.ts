import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { CorePikkuRouteHandler, CorePikkuWebsocket } from '../src/index.js'

const createMockWebSocket = () => {
  const sent: unknown[] = []
  const ws = {
    binaryType: '',
    onmessage: null as unknown,
    send: (data: unknown) => {
      sent.push(data)
    },
  }
  return { ws: ws as unknown as WebSocket, sent }
}

describe('@pikku/websocket', () => {
  test('exports the public websocket client API', () => {
    assert.equal(typeof CorePikkuWebsocket, 'function')
    assert.equal(typeof CorePikkuRouteHandler, 'function')
  })

  test('resume controls are private only after negotiation and close ends participation', () => {
    const control = '\u001epikku:'
    const { ws, sent } = createMockWebSocket()
    const closed: number[] = []
    Object.assign(ws, {
      readyState: 1,
      close: (code: number) => closed.push(code),
    })
    const client = new CorePikkuWebsocket(ws)
    const received: unknown[] = []
    client.subscribe((value) => received.push(value))
    const emit = (data: string) => ws.onmessage?.({ data } as MessageEvent)
    emit(control + 'ready:unsolicited')
    emit(control + 'ping')
    assert.deepEqual(received, [
      control + 'ready:unsolicited',
      control + 'ping',
    ])
    assert.deepEqual(sent, [])
    emit(control + 'hello')
    emit(control + 'ready:one.key')
    emit(control + 'ping')
    emit('{"ok":true}')
    client.close()
    client.close()
    assert.deepEqual(sent, [
      control + 'open:',
      control + 'pong',
      control + 'leave',
    ])
    assert.deepEqual(closed, [1000])
    assert.deepEqual(received, [
      control + 'ready:unsolicited',
      control + 'ping',
      { ok: true },
    ])
  })

  test('a reconnect factory opens a fresh socket when the host never negotiated resume', async () => {
    const first = createMockWebSocket()
    const second = createMockWebSocket()
    let disconnect!: (event: { code: number }) => void
    Object.assign(first.ws, {
      addEventListener: (type: string, callback: typeof disconnect) => {
        if (type === 'close') disconnect = callback
      },
    })
    Object.assign(second.ws, { close() {} })
    let connected!: () => void
    const opened = new Promise<void>((resolve) => {
      connected = resolve
    })
    const client = new CorePikkuWebsocket(first.ws, () => {
      connected()
      return second.ws
    })
    const received: unknown[] = []
    client.subscribe((value) => received.push(value))
    disconnect({ code: 1006 })
    await opened
    first.ws.onmessage?.({ data: '"late"' } as MessageEvent)
    second.ws.onmessage?.({ data: '"new"' } as MessageEvent)
    client.send({ watch: true })
    client.close()
    assert.deepEqual(received, ['new'])
    assert.deepEqual(first.sent, [])
    assert.deepEqual(second.sent, ['{"watch":true}'])
  })

  test('send serialises the payload as JSON', () => {
    const { ws, sent } = createMockWebSocket()
    const client = new CorePikkuWebsocket(ws)

    client.send({ hello: 'world' })

    assert.deepEqual(sent, [JSON.stringify({ hello: 'world' })])
  })

  test('sendBinary forwards an ArrayBuffer unchanged', () => {
    const { ws, sent } = createMockWebSocket()
    const client = new CorePikkuWebsocket(ws)
    const buffer = new ArrayBuffer(8)

    client.sendBinary(buffer)

    assert.equal(sent.length, 1)
    assert.equal(sent[0], buffer)
  })

  test('sendBinary forwards a Uint8Array view unchanged', () => {
    const { ws, sent } = createMockWebSocket()
    const client = new CorePikkuWebsocket(ws)
    const view = new Uint8Array([1, 2, 3])

    client.sendBinary(view)

    assert.equal(sent.length, 1)
    assert.equal(sent[0], view)
  })
})
