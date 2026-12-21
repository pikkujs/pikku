import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { wireChannel } from '@pikku/core/channel'
import { addFunction } from '@pikku/core/function'
import { httpRouter, wireHTTP } from '@pikku/core/http'
import {
  pikkuState,
  resetPikkuState,
  setSingletonServices,
} from '@pikku/core/state'
import type { Logger } from '@pikku/core/services'
import { PikkuBunServer } from '../src/pikku-bun-server.js'

/** Past the latest moment Bun's 10s default cuts a quiet connection, about 12s. */
const QUIET_MS = 13_000

/**
 * Writes `first`, then `next` once something answers, and reports what came back
 * and how long the server kept the connection.
 */
const holdOpen = async (port: number, first: string, next?: string) => {
  const started = performance.now()
  let received = ''
  let pending = next
  const { promise, resolve } = Promise.withResolvers<void>()
  const socket = await Bun.connect({
    hostname: '127.0.0.1',
    port,
    socket: {
      data(open, data) {
        received += data.toString()
        if (pending) open.write(pending)
        pending = undefined
      },
      close: () => resolve(),
    },
  })
  socket.write(first)
  const gaveUp = setTimeout(() => socket.end(), 20_000)
  await promise
  clearTimeout(gaveUp)
  return { received, seconds: (performance.now() - started) / 1000 }
}

const request = (path: string) => `GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`

const errors: string[] = []
const logger = {
  info: () => {},
  error: (message: string) => errors.push(message),
  warn: () => {},
  debug: () => {},
  trace: () => {},
  setLevel: () => {},
} as unknown as Logger

const wire = (
  method: 'get' | 'post',
  route: string,
  id: string,
  func: (services: unknown, data: any) => Promise<unknown>
) => {
  pikkuState(null, 'function', 'meta')[id] = {
    pikkuFuncId: id,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
  pikkuState(null, 'http', 'meta')[method][route] = {
    pikkuFuncId: id,
    route,
    method,
  } as any
  addFunction(id, { func, auth: false } as any)
  wireHTTP({ method, route, func: { func, auth: false }, auth: false } as any)
}

describe('PikkuBunServer with a server-rendered frontend', () => {
  let server: PikkuBunServer
  let tmpDir: string
  let origin: string
  const releaseSlow = Promise.withResolvers<void>()

  before(async () => {
    resetPikkuState()
    httpRouter.reset()
    setSingletonServices({
      logger,
      schema: {
        compileSchema: () => {},
        getSchemaNames: () => new Set<string>(),
      },
    } as any)
    tmpDir = mkdtempSync(join(tmpdir(), 'pikku-bun-ssr-'))
    writeFileSync(join(tmpDir, 'app.js'), 'console.log("app")')

    wire('get', '/things', 'listThings', async () => ({ from: 'backend' }))
    wire('post', '/echo', 'echo', async (_services, data) => data)
    wire('get', '/slow', 'slow', async () => {
      await releaseSlow.promise
      return {}
    })
    wire('get', '/api/kept', 'kept', async () => ({ from: 'kept' }))

    pikkuState(null, 'channel', 'meta').live = {
      name: 'live',
      route: '/live',
      input: null,
      connect: null,
      disconnect: null,
      message: null,
      messageWirings: {},
    } as any
    wireChannel({ name: 'live', route: '/live', auth: false } as any)

    server = new PikkuBunServer(
      {
        port: 0,
        hostname: '127.0.0.1',
        staticMounts: [
          {
            urlPrefix: '/',
            directory: '',
            assets: {
              'assets/app.js': join(tmpDir, 'app.js'),
              'api/shadow': join(tmpDir, 'app.js'),
            },
          },
        ],
        frontendFetch: async (request: Request) => {
          const { pathname } = new URL(request.url)
          if (pathname === '/boom') throw new Error('render failed')
          if (pathname === '/quiet') await Bun.sleep(QUIET_MS)
          if (pathname === '/redirect') {
            return new Response(null, {
              status: 302,
              headers: { location: '/' },
            })
          }
          return new Response(
            `<h1>${request.method} ${pathname}</h1>${await request.text()}`,
            { headers: { 'content-type': 'text/html' } }
          )
        },
      } as any,
      logger,
      { maxBodySize: 64 }
    )
    await server.init()
    await server.start()
    origin = `http://127.0.0.1:${server.port}`
  })

  after(async () => {
    releaseSlow.resolve()
    await server.stop()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  test('renders every path nothing else claims, the root included', async () => {
    for (const path of ['/', '/app/settings']) {
      const response = await fetch(`${origin}${path}`)
      assert.equal(await response.text(), `<h1>GET ${path}</h1>`)
    }
  })

  test('hands over the method and body of an unclaimed request', async () => {
    const response = await fetch(`${origin}/_serverFn/x`, {
      method: 'POST',
      body: 'payload',
    })
    assert.equal(await response.text(), '<h1>POST /_serverFn/x</h1>payload')
  })

  test('an embedded asset and a wired route are not rendered', async () => {
    const asset = await fetch(`${origin}/assets/app.js`)
    assert.equal(await asset.text(), 'console.log("app")')
    const route = await fetch(`${origin}/things`)
    assert.deepEqual(await route.json(), { from: 'backend' })
  })

  test(
    "waits for a render that stays quiet past Bun's default idle timeout",
    { timeout: 30_000 },
    async () => {
      const responses = await Promise.all([
        fetch(`${origin}/quiet`),
        fetch(`${origin}/quiet`, { method: 'POST', body: 'sent' }),
      ])
      assert.match(await responses[0].text(), /GET \/quiet/)
      assert.match(await responses[1].text(), /POST \/quiet<\/h1>sent/)
    }
  )

  test(
    'keeps the longer timeout to the rendering of the response',
    { timeout: 30_000 },
    async () => {
      const [streamed, bodyless, thenBackend, unsentBody] = await Promise.all([
        holdOpen(server.port, request('/page')),
        holdOpen(server.port, request('/redirect')),
        holdOpen(server.port, request('/page'), request('/slow')),
        holdOpen(
          server.port,
          'POST /page HTTP/1.1\r\nHost: x\r\nContent-Length: 8\r\n\r\n'
        ),
      ])
      assert.match(streamed.received, /GET \/page/)
      assert.match(bodyless.received, /302/)
      assert.equal(thenBackend.received.match(/HTTP\/1\.1/g)?.length, 1)
      assert.equal(unsentBody.received.includes('200 OK'), false)
      for (const { seconds } of [streamed, bodyless, thenBackend, unsentBody]) {
        assert.ok(seconds < 18, `the connection was held for ${seconds}s`)
      }
    }
  )

  test(
    'takes frontendIdleTimeout for the rendering',
    { timeout: 30_000 },
    async () => {
      const impatient = new PikkuBunServer(
        {
          port: 0,
          hostname: '127.0.0.1',
          frontendIdleTimeout: 4,
          frontendFetch: async () => {
            await Bun.sleep(QUIET_MS)
            return new Response('too late')
          },
        } as any,
        logger,
        {}
      )
      await impatient.init()
      await impatient.start()
      try {
        await assert.rejects(fetch(`http://127.0.0.1:${impatient.port}/page`))
      } finally {
        await impatient.stop()
      }
    }
  )

  test('reaches an unprefixed route through /api, with its body', async () => {
    const list = await fetch(`${origin}/api/things`)
    assert.deepEqual(await list.json(), { from: 'backend' })
    const echo = await fetch(`${origin}/api/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'pikku' }),
    })
    assert.deepEqual(await echo.json(), { name: 'pikku' })
  })

  test('keeps the prefix for a route wired under /api', async () => {
    const response = await fetch(`${origin}/api/kept`)
    assert.deepEqual(await response.json(), { from: 'kept' })
  })

  test('an unknown /api path is a backend 404, never a page', async () => {
    const response = await fetch(`${origin}/api/nothing`)
    assert.equal(response.status, 404)
    assert.doesNotMatch(await response.text(), /<h1>/)
  })

  test('opens a websocket channel through /api', async () => {
    for (const path of ['/live', '/api/live']) {
      const socket = new WebSocket(`${origin.replace('http', 'ws')}${path}`)
      const opened = await new Promise<boolean>((resolve) => {
        socket.onopen = () => resolve(true)
        socket.onerror = () => resolve(false)
      })
      socket.close()
      assert.equal(opened, true, path)
    }
  })

  test('refuses a body over maxBodySize before rendering, chunked too', async () => {
    const declared = await fetch(`${origin}/_serverFn/x`, {
      method: 'POST',
      body: 'x'.repeat(65),
    })
    assert.equal(declared.status, 413)
    const chunked = await fetch(`${origin}/_serverFn/x`, {
      method: 'POST',
      body: new ReadableStream({
        start(controller) {
          for (let i = 0; i < 5; i++) {
            controller.enqueue(new TextEncoder().encode('x'.repeat(20)))
          }
          controller.close()
        },
      }),
      duplex: 'half',
    } as RequestInit)
    assert.equal(chunked.status, 413)
  })

  test('serves no static file under /api, and strips the prefix once', async () => {
    for (const path of ['/api/shadow', '/api/api/kept', '/api/api/things']) {
      const response = await fetch(`${origin}${path}`)
      assert.equal(response.status, 404, path)
    }
  })

  test('a preflight stays with the backend', async () => {
    const response = await fetch(`${origin}/api/things`, { method: 'OPTIONS' })
    assert.equal(response.status, 204)
  })

  test('a render that throws answers 500 and is logged', async () => {
    const response = await fetch(`${origin}/boom`)
    assert.equal(response.status, 500)
    assert.ok(errors.some((message) => message.includes('/boom')))
  })
})
