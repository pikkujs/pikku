import assert from 'node:assert/strict'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, test } from 'node:test'
import express from 'express'

import { ExpressPikkuHTTPResponse } from '../src/express-pikku-http-response.js'

const serve = async (
  onResponse: (response: ExpressPikkuHTTPResponse) => void
): Promise<{ server: Server; port: number }> => {
  const app = express()
  app.get('/stream', (_req, res) => {
    const response = new ExpressPikkuHTTPResponse(res)
    response.setMode('stream')
    response.header('Content-Type', 'text/event-stream')
    onResponse(response)
    response.flush()
  })
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  return { server, port: (server.address() as AddressInfo).port }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Waits for the condition rather than a fixed time, which a busy CI runner can
// outlast. On timeout it returns, and the assertion after it reports the state.
const until = async (condition: () => boolean) => {
  const deadline = Date.now() + 10_000
  while (!condition() && Date.now() < deadline) await sleep(5)
}

describe('ExpressPikkuHTTPResponse over a real socket', () => {
  test('a heartbeat is a comment frame the client receives', async () => {
    let response!: ExpressPikkuHTTPResponse
    const { server, port } = await serve((r) => (response = r))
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
    await opened
    response.heartbeat()
    response.arrayBuffer('hello')
    const expected = ':\n\ndata: hello\n\n'
    await until(() => chunks.join('').length >= expected.length)
    assert.equal(chunks.join(''), expected)
    req.destroy()
    server.closeAllConnections()
    server.close()
  })

  test('every line of a text stays in its one event', async () => {
    let response!: ExpressPikkuHTTPResponse
    const { server, port } = await serve((r) => (response = r))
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
    server.closeAllConnections()
    server.close()
  })

  test('onClose fires once when the client disconnects', async () => {
    let closed = 0
    let signalClosed!: () => void
    const firstClose = new Promise<void>((resolve) => (signalClosed = resolve))
    const { server, port } = await serve((r) =>
      r.onClose(() => {
        closed++
        signalClosed()
      })
    )
    const req = request({ port, host: '127.0.0.1', path: '/stream' })
    const opened = new Promise<void>((resolve) =>
      req.on('response', () => resolve())
    )
    req.on('error', () => {})
    req.end()
    await opened
    assert.equal(closed, 0)
    req.destroy()
    let timer!: ReturnType<typeof setTimeout>
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('onClose did not fire after disconnect')),
        10_000
      )
    })
    try {
      await Promise.race([firstClose, timeout])
    } finally {
      clearTimeout(timer)
    }
    await sleep(50)
    assert.equal(closed, 1)
    server.closeAllConnections()
    server.close()
  })
})
