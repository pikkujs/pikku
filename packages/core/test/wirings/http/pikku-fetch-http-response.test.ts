import { describe, test } from 'node:test'
import assert from 'assert'
import { PikkuFetchHTTPResponse } from '../../../src/wirings/http/pikku-fetch-http-response.js'

describe('PikkuFetchHTTPResponse', () => {
  test('sets status code', () => {
    const res = new PikkuFetchHTTPResponse().status(404).toResponse()
    assert.strictEqual(res.status, 404)
  })

  test('sets headers', async () => {
    const res = new PikkuFetchHTTPResponse()
      .header('X-Test', 'value')
      .header('X-Multi', ['a', 'b'])
      .toResponse()

    assert.strictEqual(res.headers.get('X-Test'), 'value')
    const multi = res.headers.get('X-Multi')?.split(', ')
    assert.deepEqual(multi, ['a', 'b'])
  })

  test('converting a response twice keeps one copy of each cookie', () => {
    const outgoing = new PikkuFetchHTTPResponse()
      .header('set-cookie', 'raw=header')
      .cookie('first', 'old', {})
      .cookie('first', 'latest', {})
    for (let i = 0; i < 2; i++) {
      const sent = outgoing.toResponse()
      assert.deepEqual(sent.headers.getSetCookie(), [
        'raw=header',
        'first=latest',
      ])
    }
  })

  test('only a successfully built response commits headers', () => {
    const outgoing = new PikkuFetchHTTPResponse().status(100)
    assert.equal(outgoing.headersSent, false)
    assert.throws(() => outgoing.toResponse())
    assert.equal(outgoing.headersSent, false)
    outgoing.status(200).toResponse()
    assert.equal(outgoing.headersSent, true)
  })

  test('sets cookies', () => {
    const res = new PikkuFetchHTTPResponse()
      .cookie('token', 'abc123', { httpOnly: true, path: '/' })
      .cookie('other', 'val', { maxAge: 3600 })
      .toResponse()

    const setCookieHeader = res.headers.get('Set-Cookie')
    assert.ok(setCookieHeader)

    const cookies = setCookieHeader!.split(', ')
    assert.ok(cookies.some((c) => c.startsWith('token=abc123')))
    assert.ok(cookies.some((c) => c.startsWith('other=val')))
  })

  test('json sets correct content type and body', async () => {
    const res = new PikkuFetchHTTPResponse()
      .json({ hello: 'world' })
      .toResponse()

    assert.strictEqual(res.headers.get('Content-Type'), 'application/json')
    const body = await res.json()
    assert.deepEqual(body, { hello: 'world' })
  })

  test('text sets correct content type and body', async () => {
    const res = new PikkuFetchHTTPResponse().text('hello').toResponse()

    assert.strictEqual(res.headers.get('Content-Type'), 'text/plain')
    const text = await res.text()
    assert.strictEqual(text, 'hello')
  })

  test('html sets correct content type and body', async () => {
    const res = new PikkuFetchHTTPResponse().html('<p>hi</p>').toResponse()

    assert.strictEqual(res.headers.get('Content-Type'), 'text/html')
    const text = await res.text()
    assert.strictEqual(text, '<p>hi</p>')
  })

  test('arrayBuffer sets correct content type', async () => {
    const buffer = new Uint8Array([1, 2, 3]).buffer
    const res = new PikkuFetchHTTPResponse().arrayBuffer(buffer).toResponse()

    assert.strictEqual(
      res.headers.get('Content-Type'),
      'application/octet-stream'
    )
    const body = await res.arrayBuffer()
    assert.deepEqual(new Uint8Array(body), new Uint8Array([1, 2, 3]))
  })

  test('redirect sets Location header and status', () => {
    const res = new PikkuFetchHTTPResponse()
      .redirect('/login', 301)
      .toResponse()

    assert.strictEqual(res.status, 301)
    assert.strictEqual(res.headers.get('Location'), '/login')
  })

  test('redirect rejects invalid redirect locations', () => {
    assert.throws(
      () => new PikkuFetchHTTPResponse().redirect('login'),
      /Invalid redirect location/
    )
  })

  test('send stores raw body content', async () => {
    const res = new PikkuFetchHTTPResponse().send('plain-body').toResponse()

    assert.strictEqual(await res.text(), 'plain-body')
  })

  test('stream mode writes json/text/html/arrayBuffer and close completes the stream', async () => {
    const res = new PikkuFetchHTTPResponse()
    res.setMode('stream')
    res.json({ hello: 'world' })
    res.text('plain')
    res.html('<p>html</p>')
    res.arrayBuffer('bytes')
    res.close()

    const response = res.toResponse()
    const text = await response.text()

    assert.ok(text.startsWith(':\n\n'))
    assert.ok(text.includes('data: {"hello":"world"}\n\n'))
    assert.ok(text.includes('data: plain\n\n'))
    assert.ok(text.includes('data: <p>html</p>\n\n'))
    assert.ok(text.includes('data: bytes\n\n'))
  })

  test('one multiline send produces one event with every data line intact', async () => {
    const res = new PikkuFetchHTTPResponse()
    res.setMode('stream')
    res.text('a\r\nb\rc\n')
    res.arrayBuffer('one\n\nend')
    res.text('')
    res.close()

    assert.strictEqual(
      await res.toResponse().text(),
      ':\n\ndata: a\ndata: b\ndata: c\ndata: \n\ndata: one\ndata: \ndata: end\n\ndata: \n\n'
    )
  })

  test('toResponse preserves the instance status over response init args', () => {
    const res = new PikkuFetchHTTPResponse()
      .status(201)
      .json({ ok: true })
      .toResponse({ status: 202 })

    assert.strictEqual(res.status, 201)
  })
})

describe('PikkuFetchHTTPResponse onClose', () => {
  test('fires when the reader cancels the stream', async () => {
    const response = new PikkuFetchHTTPResponse()
    response.setMode('stream')
    let closed = 0
    response.onClose(() => closed++)
    await response.toResponse().body!.cancel()
    assert.equal(closed, 1)
  })

  test('fires once when the server closes the stream', () => {
    const response = new PikkuFetchHTTPResponse()
    response.setMode('stream')
    let closed = 0
    response.onClose(() => closed++)
    response.close()
    response.close()
    assert.equal(closed, 1)
  })
})

describe('PikkuFetchHTTPResponse heartbeat', () => {
  test('writes a comment frame, not a data frame', async () => {
    const response = new PikkuFetchHTTPResponse()
    response.setMode('stream')
    response.heartbeat()
    response.close()
    assert.equal(await response.toResponse().text(), ':\n\n:\n\n')
  })

  test('does nothing after the stream closed', async () => {
    const response = new PikkuFetchHTTPResponse()
    response.setMode('stream')
    response.close()
    response.heartbeat()
    assert.equal(await response.toResponse().text(), ':\n\n')
  })
})
