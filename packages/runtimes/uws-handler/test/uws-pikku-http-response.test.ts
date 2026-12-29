import assert from 'node:assert/strict'
import { request } from 'node:http'
import { describe, test } from 'node:test'
import type uWSType from 'uWebSockets.js'

import { UWSPikkuHTTPResponse } from '../src/uws-pikku-http-response.js'

// uWebSockets.js is a native module that loads on Node only (not under Bun),
// so these real-socket tests skip where it cannot load.
const uWS: typeof uWSType | undefined = await import('uWebSockets.js')
  .then((m) => m.default ?? (m as any))
  .catch(() => undefined)

const serve = async (
  onResponse: (response: UWSPikkuHTTPResponse) => void
): Promise<{ port: number; close: () => void }> => {
  const app = uWS!.App()
  app.get('/stream', (res) => {
    let aborted = false
    const listeners: Array<() => void> = []
    res.onAborted(() => {
      aborted = true
      for (const listener of listeners) listener()
    })
    const response = new UWSPikkuHTTPResponse(
      res,
      () => aborted,
      (listener) => listeners.push(listener)
    )
    response.setMode('stream')
    response.header('Content-Type', 'text/event-stream')
    onResponse(response)
    response.flushHeaders()
  })
  const socket = await new Promise<uWSType.us_listen_socket>(
    (resolve, reject) =>
      app.listen('127.0.0.1', 0, (s) =>
        s ? resolve(s) : reject(new Error('uWS could not listen'))
      )
  )
  return {
    port: uWS!.us_socket_local_port(socket),
    close: () => uWS!.us_listen_socket_close(socket),
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Waits for the condition rather than a fixed time, which a busy CI runner can
// outlast. On timeout it returns, and the assertion after it reports the state.
const until = async (condition: () => boolean) => {
  const deadline = Date.now() + 10_000
  while (!condition() && Date.now() < deadline) await sleep(5)
}

describe('UWSPikkuHTTPResponse over a real socket', { skip: !uWS }, () => {
  test('a heartbeat is a comment frame the client receives', async () => {
    let response!: UWSPikkuHTTPResponse
    const { port, close } = await serve((r) => (response = r))
    const chunks: string[] = []
    const req = request({ port, host: '127.0.0.1', path: '/stream' })
    const opened = new Promise<void>((resolve) => {
      req.on('response', (res) => {
        res.setEncoding('utf8')
        res.on('data', (chunk) => chunks.push(chunk))
        resolve()
      })
    })
    req.end()
    await until(() => response !== undefined)
    response.heartbeat()
    response.arrayBuffer('hello')
    await opened
    const expected = ':\n\ndata: hello\n\n'
    await until(() => chunks.join('').length >= expected.length)
    assert.equal(chunks.join(''), expected)
    req.destroy()
    close()
  })

  test('binary data in a stream is written as its text', async () => {
    let response!: UWSPikkuHTTPResponse
    const { port, close } = await serve((r) => (response = r))
    const chunks: string[] = []
    const req = request({ port, host: '127.0.0.1', path: '/stream' })
    req.on('error', () => {})
    req.on('response', (res) => {
      res.setEncoding('utf8')
      res.on('data', (chunk) => chunks.push(chunk))
    })
    req.end()
    await until(() => response !== undefined)
    const bytes = new TextEncoder().encode('hello')
    response.arrayBuffer(bytes.buffer)
    response.arrayBuffer(bytes)
    const expected = 'data: hello\n\ndata: hello\n\n'
    await until(() => chunks.join('').length >= expected.length)
    assert.equal(chunks.join(''), expected)
    req.destroy()
    close()
  })

  test('every line of a text stays in its one event', async () => {
    let response!: UWSPikkuHTTPResponse
    const { close, port } = await serve((r) => (response = r))
    const chunks: string[] = []
    const req = request({ port, host: '127.0.0.1', path: '/stream' })
    req.on('error', () => {})
    req.on('response', (res) => {
      res.setEncoding('utf8')
      res.on('data', (chunk) => chunks.push(chunk))
    })
    req.end()
    await until(() => response !== undefined)
    response.arrayBuffer('a\nb\r\n\rc')
    const expected = 'data: a\ndata: b\ndata: \ndata: c\n\n'
    await until(() => chunks.join('').length >= expected.length)
    assert.equal(chunks.join(''), expected)
    req.destroy()
    close()
  })

  test('onClose fires once when the client disconnects', async () => {
    let closed = 0
    let response: UWSPikkuHTTPResponse | undefined
    const { port, close } = await serve((r) => {
      response = r
      r.onClose(() => closed++)
    })
    const req = request({ port, host: '127.0.0.1', path: '/stream' })
    req.on('error', () => {})
    req.on('response', () => {})
    req.end()
    await until(() => response !== undefined)
    assert.equal(closed, 0)
    req.destroy()
    await until(() => closed > 0)
    await sleep(50)
    assert.equal(closed, 1)
    close()
  })

  test('onClose fires when the server closes the stream', async () => {
    let closed = 0
    let response!: UWSPikkuHTTPResponse
    const { port, close } = await serve((r) => {
      response = r
      r.onClose(() => closed++)
    })
    const req = request({ port, host: '127.0.0.1', path: '/stream' })
    req.on('error', () => {})
    req.on('response', (res) => res.resume())
    req.end()
    await until(() => response !== undefined)
    response.close()
    await until(() => closed > 0)
    await sleep(50)
    assert.equal(closed, 1)
    req.destroy()
    close()
  })
})
