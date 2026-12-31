import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  toWebRequest,
  applyWebResponse,
} from '../../../src/wirings/http/web-request.js'
import { PikkuFetchHTTPRequest } from '../../../src/wirings/http/pikku-fetch-http-request.js'
import type {
  PikkuHTTPRequest,
  PikkuHTTPResponse,
  PikkuQuery,
} from '../../../src/wirings/http/http.types.js'

const createMockRequest = (
  overrides: Partial<{
    method: string
    path: string
    headers: Record<string, string>
    query: Record<string, string>
    body: ArrayBuffer
  }> = {}
): PikkuHTTPRequest => ({
  method: () => (overrides.method ?? 'get') as any,
  path: () => overrides.path ?? '/test',
  headers: () => overrides.headers ?? {},
  header: (name: string) =>
    (overrides.headers ?? {})[name.toLowerCase()] ?? null,
  cookie: () => null,
  params: () => ({}),
  setParams: () => {},
  query: () => (overrides.query ?? {}) as PikkuQuery,
  json: async () => ({}),
  arrayBuffer: async () => overrides.body ?? new ArrayBuffer(0),
  data: async () => ({}) as any,
})

const createMockResponse = () => {
  const state = {
    statusCode: 0,
    headers: {} as Record<string, string | string[]>,
    body: null as string | Uint8Array | null,
    redirectUrl: null as string | null,
    redirectStatus: null as number | null,
  }

  const res: PikkuHTTPResponse = {
    status(code: number) {
      state.statusCode = code
      return res
    },
    header(name: string, value: string | string[]) {
      state.headers[name.toLowerCase()] = value
      return res
    },
    cookie() {
      return res
    },
    json() {
      return res
    },
    arrayBuffer(data: any) {
      // Recorded as given. Coercing a non-string to null here would have hidden
      // a body that arrived as bytes, which is the case worth testing.
      state.body = data ?? null
      return res
    },
    redirect(location: string, status?: number) {
      state.redirectUrl = location
      state.redirectStatus = status ?? 302
      return res
    },
  }

  return { res, state }
}

describe('toWebRequest', () => {
  test('converts a GET request with correct URL and method', async () => {
    const req = createMockRequest({
      method: 'get',
      path: '/api/test',
      headers: { host: 'example.com' },
    })

    const webReq = toWebRequest(req)

    assert.equal(webReq.method, 'GET')
    assert.equal(new URL(webReq.url).pathname, '/api/test')
    assert.equal(new URL(webReq.url).host, 'example.com')
    assert.equal(webReq.body, null)
  })

  test('copies query parameters', async () => {
    const req = createMockRequest({
      query: { search: 'hello', page: '2' },
    })

    const webReq = toWebRequest(req)
    const url = new URL(webReq.url)

    assert.equal(url.searchParams.get('search'), 'hello')
    assert.equal(url.searchParams.get('page'), '2')
  })

  test('keeps a query name with a dot, and every value of a repeated one', async () => {
    const dotted = toWebRequest(
      new PikkuFetchHTTPRequest(
        new Request('http://localhost/auth?openid.mode=id&openid.ns.x=1&q=a')
      )
    )
    assert.equal(
      new URL(dotted.url).search,
      '?openid.mode=id&openid.ns.x=1&q=a'
    )

    // Express hands a repeated name over as a list.
    const repeated = toWebRequest(
      createMockRequest({ query: { resource: ['a', 'b,c'] } as any })
    )
    assert.deepEqual(new URL(repeated.url).searchParams.getAll('resource'), [
      'a',
      'b,c',
    ])
  })

  test('copies all headers', async () => {
    const req = createMockRequest({
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer abc123',
        host: 'localhost',
      },
    })

    const webReq = toWebRequest(req)

    assert.equal(webReq.headers.get('content-type'), 'application/json')
    assert.equal(webReq.headers.get('authorization'), 'Bearer abc123')
  })

  test('uses custom baseUrl when provided', async () => {
    const req = createMockRequest({ path: '/callback' })

    const webReq = toWebRequest(req, 'https://myapp.com')
    const url = new URL(webReq.url)

    assert.equal(url.origin, 'https://myapp.com')
    assert.equal(url.pathname, '/callback')
  })

  test('falls back to localhost when no host header', async () => {
    const req = createMockRequest({ path: '/test' })

    const webReq = toWebRequest(req)
    const url = new URL(webReq.url)

    assert.equal(url.host, 'localhost')
  })

  test('POST request includes streaming body', async () => {
    const bodyContent = JSON.stringify({
      username: 'admin',
      password: 'secret',
    })
    const encoder = new TextEncoder()
    const bodyBuffer = encoder.encode(bodyContent).buffer as ArrayBuffer

    const req = createMockRequest({
      method: 'post',
      path: '/signin',
      headers: { 'content-type': 'application/json', host: 'localhost' },
      body: bodyBuffer,
    })

    const webReq = toWebRequest(req)

    assert.equal(webReq.method, 'POST')
    assert.notEqual(webReq.body, null)

    const text = await webReq.text()
    assert.equal(text, bodyContent)
  })

  test('reconstructs JSON body from pre-parsed request data when arrayBuffer is empty', async () => {
    const req = createMockRequest({
      method: 'post',
      path: '/json-body',
      headers: { 'content-type': 'application/json', host: 'localhost' },
      body: new ArrayBuffer(0),
    })

    req.json = async () => ({ hello: 'world' })

    const webReq = toWebRequest(req)

    assert.equal(await webReq.text(), '{"hello":"world"}')
  })

  test('reconstructs form-urlencoded body from pre-parsed request data when arrayBuffer is empty', async () => {
    const req = createMockRequest({
      method: 'post',
      path: '/form-body',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        host: 'localhost',
      },
      body: new ArrayBuffer(0),
    })

    req.json = async () => ({ name: 'Alice', role: 'admin' })

    const webReq = toWebRequest(req)
    const text = await webReq.text()

    assert.ok(
      text === 'name=Alice&role=admin' || text === 'role=admin&name=Alice'
    )
  })

  test('GET request has no body', async () => {
    const req = createMockRequest({ method: 'get' })
    const webReq = toWebRequest(req)
    assert.equal(webReq.body, null)
  })

  test('HEAD request has no body', async () => {
    const req = createMockRequest({ method: 'head' })
    const webReq = toWebRequest(req)
    assert.equal(webReq.body, null)
  })

  test('OPTIONS request has no body', async () => {
    const req = createMockRequest({ method: 'options' })
    const webReq = toWebRequest(req)
    assert.equal(webReq.body, null)
  })
})

describe('applyWebResponse', () => {
  test('copies status code', async () => {
    const { res, state } = createMockResponse()
    const webRes = new Response('OK', { status: 201 })

    await applyWebResponse(res, webRes)

    assert.equal(state.statusCode, 201)
  })

  test('copies response headers', async () => {
    const { res, state } = createMockResponse()
    const webRes = new Response('', {
      status: 200,
      headers: {
        'content-type': 'text/html',
        'x-custom': 'value',
      },
    })

    await applyWebResponse(res, webRes)

    assert.equal(state.headers['content-type'], 'text/html')
    assert.equal(state.headers['x-custom'], 'value')
  })

  test('handles redirect via location header', async () => {
    const { res, state } = createMockResponse()
    const webRes = new Response(null, {
      status: 302,
      headers: { location: 'https://github.com/login/oauth/authorize' },
    })

    await applyWebResponse(res, webRes)

    assert.equal(state.redirectUrl, 'https://github.com/login/oauth/authorize')
    assert.equal(state.statusCode, 302)
  })

  test('writes text body', async () => {
    const { res, state } = createMockResponse()
    const webRes = new Response('{"session": true}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })

    await applyWebResponse(res, webRes)

    assert.equal(state.body, '{"session": true}')
  })

  test('does not write empty body', async () => {
    const { res, state } = createMockResponse()
    const webRes = new Response(null, { status: 204 })

    await applyWebResponse(res, webRes)

    assert.equal(state.body, null)
    assert.equal(state.statusCode, 204)
  })

  test('collects multiple set-cookie headers via getSetCookie without duplicates', async () => {
    const { res, state } = createMockResponse()
    const webRes = new Response('{"csrfToken":"abc"}', { status: 200 })
    const cookies = [
      'better-auth.session_token=abc; Path=/; HttpOnly',
      'better-auth.callback-url=http%3A%2F%2Flocalhost; Path=/; HttpOnly',
    ]
    ;(webRes.headers as any).getSetCookie = () => cookies

    await applyWebResponse(res, webRes)

    assert.deepEqual(state.headers['set-cookie'], cookies)
    assert.equal(state.body, '{"csrfToken":"abc"}')
  })

  test('falls back to forEach for set-cookie when getSetCookie is absent', async () => {
    const { res, state } = createMockResponse()
    const headers = new Headers()
    headers.append('Set-Cookie', 'a=1; Path=/')
    headers.append('Set-Cookie', 'b=2; Path=/')
    const webRes = new Response(null, { status: 200, headers })
    delete (webRes.headers as any).getSetCookie

    await applyWebResponse(res, webRes)

    const setCookies = state.headers['set-cookie'] as string[]
    assert.ok(setCookies.some((c) => c.includes('a=1')))
    assert.ok(setCookies.some((c) => c.includes('b=2')))
  })

  test('uses res.send when available and skips transport headers', async () => {
    const sent: string[] = []
    const { state } = createMockResponse()
    const res: PikkuHTTPResponse = {
      status(code: number) {
        state.statusCode = code
        return res
      },
      header(name: string, value: string | string[]) {
        state.headers[name.toLowerCase()] = value
        return res
      },
      cookie() {
        return res
      },
      json() {
        return res
      },
      arrayBuffer() {
        throw new Error('arrayBuffer should not be used when send exists')
      },
      send(data: string | ArrayBuffer | Buffer) {
        sent.push(String(data))
        return res
      },
      redirect(location: string, status?: number) {
        state.redirectUrl = location
        state.redirectStatus = status ?? 302
        return res
      },
    }

    const webRes = new Response('payload', {
      status: 200,
      headers: {
        'content-length': '7',
        'transfer-encoding': 'chunked',
        'x-custom': 'ok',
      },
    })

    await applyWebResponse(res, webRes)

    assert.deepEqual(sent, ['payload'])
    assert.equal(state.headers['x-custom'], 'ok')
    assert.equal(state.headers['content-length'], undefined)
    assert.equal(state.headers['transfer-encoding'], undefined)
  })

  test('passes a binary body through byte for byte', async () => {
    // Reading a body as text is lossy for anything that is not valid UTF-8:
    // 0x8e is not, and decoding it produces U+FFFD, which re-encodes to three
    // bytes. A WASM module or a model file goes over the wire bigger than it
    // started and no longer parses, with a 200 and nothing logged either side.
    const { res, state } = createMockResponse()
    const bytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x8e, 0xff])
    const webRes = new Response(bytes, {
      status: 200,
      headers: { 'content-type': 'application/wasm' },
    })

    await applyWebResponse(res, webRes)

    assert.deepEqual(new Uint8Array(state.body as Uint8Array), bytes)
  })

  test('still writes a JSON body as text', async () => {
    const { res, state } = createMockResponse()
    const webRes = new Response('{"ok":true}', {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })

    await applyWebResponse(res, webRes)

    assert.equal(state.body, '{"ok":true}')
  })
})

describe('applyWebResponse streaming', () => {
  test('passes an event stream through without reading it', async () => {
    const { PikkuFetchHTTPResponse } =
      await import('../../../src/wirings/http/pikku-fetch-http-response.js')
    let pull = 0
    const upstream = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        pull++
        controller.enqueue(
          new TextEncoder().encode('data: {"pikkuMeta":"changed"}\n\n')
        )
      },
    })
    const res = new PikkuFetchHTTPResponse()
    await applyWebResponse(
      res,
      new Response(upstream, {
        headers: { 'content-type': 'text/event-stream' },
      })
    )
    const reader = res.toResponse().body!.getReader()
    const { value } = await reader.read()
    assert.equal(
      new TextDecoder().decode(value),
      'data: {"pikkuMeta":"changed"}\n\n'
    )
    assert.ok(pull < 5)
    await reader.cancel()
  })
})
