import { connect, type AddressInfo } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { pikkuState, resetPikkuState } from '@pikku/core/state'
import { LocalContent } from '@pikku/core/services/local-content'

import { PikkuNodeHTTPServer } from '../src/pikku-node-http-server.js'

const createMockLogger = () => ({
  info: (_msg: string) => {},
  warn: (_msg: string) => {},
  error: (_msg: string | Error) => {},
  debug: (_msg: string) => {},
  setLevel: () => {},
})

const createSigner = (key = 'test-content-signing-key-0123456789abcdef') =>
  new LocalContent(
    {
      localFileUploadPath: join(tmpdir(), 'pikku-signed-asset-verification'),
      uploadUrlPrefix: '/reaper',
      assetUrlPrefix: '/assets',
      server: 'http://127.0.0.1:3000',
    },
    { debug() {}, info() {}, warn() {}, error() {} } as any,
    key
  )

const createSignedAssetUrl = async (options: {
  origin: string
  signer: LocalContent
  path?: string
  notBefore?: number
}) =>
  new URL(
    await options.signer.signURL({
      url: `${options.origin}${options.path ?? '/assets/uploads/hello.txt'}`,
      dateLessThan: new Date(Date.now() + 60_000),
      dateGreaterThan:
        options.notBefore == null ? undefined : new Date(options.notBefore),
    })
  )

const createCapturingLogger = () => {
  const warnings: string[] = []
  const infos: string[] = []
  const capture =
    (sink: string[]) =>
    (messageOrObj: string | Record<string, any>, ..._meta: any[]) => {
      sink.push(
        typeof messageOrObj === 'string'
          ? messageOrObj
          : JSON.stringify(messageOrObj)
      )
    }
  return {
    logger: {
      info: capture(infos),
      warn: capture(warnings),
      error: (
        _messageOrObj: string | Record<string, any> | Error,
        ..._meta: any[]
      ) => {},
      debug: (
        _messageOrObj: string | Record<string, any>,
        ..._meta: any[]
      ) => {},
      setLevel: () => {},
    },
    warnings,
    infos,
  }
}

const skipContentRouteSuite = Number.parseInt(process.versions.node, 10) >= 24

describe(
  'PikkuNodeHTTPServer content routes',
  { concurrency: false, skip: skipContentRouteSuite },
  () => {
    let tmpDir: string
    let server: PikkuNodeHTTPServer | undefined

    beforeEach(async () => {
      resetPikkuState()
      tmpDir = await mkdtemp(join(tmpdir(), 'pikku-node-http-server-'))
      pikkuState(null, 'package', 'singletonServices', {
        schema: {
          compileSchema: async () => {},
          getSchemaNames: () => new Set<string>(),
        },
      } as any)
    })

    afterEach(async () => {
      if (server) {
        await server.stop()
        server = undefined
      }
      await rm(tmpDir, { recursive: true, force: true })
    })

    test('uploads files through the configured reaper path and serves them back', async () => {
      const signer = createSigner()
      pikkuState(null, 'package', 'singletonServices', {
        ...pikkuState(null, 'package', 'singletonServices'),
        content: signer,
      })

      server = new PikkuNodeHTTPServer(
        {
          hostname: '127.0.0.1',
          port: 0,
          content: {
            localFileUploadPath: tmpDir,
            uploadUrlPrefix: '/reaper',
            assetUrlPrefix: '/assets',
          },
        } as any,
        createMockLogger() as any
      )

      await server.init()
      await server.start()

      const address = server.server.address()
      assert.ok(address && typeof address === 'object')
      const origin = `http://127.0.0.1:${address.port}`

      const signedUpload = await createSignedAssetUrl({
        origin,
        path: '/reaper/uploads/hello.txt',
        signer,
      })
      const uploadResponse = await fetch(signedUpload, {
        method: 'PUT',
        headers: {
          connection: 'close',
        },
        body: Buffer.from('hello world'),
      })

      assert.equal(uploadResponse.status, 200)
      assert.equal(
        await readFile(join(tmpDir, 'uploads', 'hello.txt'), 'utf8'),
        'hello world'
      )

      const signedAssetUrl = await createSignedAssetUrl({ origin, signer })
      const assetResponse = await fetch(signedAssetUrl, {
        headers: {
          connection: 'close',
        },
      })
      assert.equal(assetResponse.status, 200)
      assert.equal(await assetResponse.text(), 'hello world')
    })

    test('rejects upload path traversal outside the configured directory', async () => {
      const signer = createSigner()
      pikkuState(null, 'package', 'singletonServices', {
        ...pikkuState(null, 'package', 'singletonServices'),
        content: signer,
      })

      server = new PikkuNodeHTTPServer(
        {
          hostname: '127.0.0.1',
          port: 0,
          content: {
            localFileUploadPath: tmpDir,
            uploadUrlPrefix: '/reaper',
            assetUrlPrefix: '/assets',
          },
        } as any,
        createMockLogger() as any
      )

      await server.init()
      await server.start()

      const address = server.server.address()
      assert.ok(address && typeof address === 'object')
      const origin = `http://127.0.0.1:${address.port}`

      // Signed for the escaping path itself, so the signature gate passes and
      // the path-traversal guard is what rejects it — not the signature check.
      const signedUpload = await createSignedAssetUrl({
        origin,
        path: '/reaper/..%2Fevil.txt',
        signer,
      })
      const response = await fetch(signedUpload, {
        method: 'PUT',
        headers: {
          connection: 'close',
        },
        body: Buffer.from('bad'),
      })

      assert.equal(response.status, 400)
      assert.equal(await response.text(), 'Invalid path')
    })

    test('rejects an unsigned upload (no signature on the PUT)', async () => {
      const signer = createSigner()
      pikkuState(null, 'package', 'singletonServices', {
        ...pikkuState(null, 'package', 'singletonServices'),
        content: signer,
      })

      server = new PikkuNodeHTTPServer(
        {
          hostname: '127.0.0.1',
          port: 0,
          content: {
            localFileUploadPath: tmpDir,
            uploadUrlPrefix: '/reaper',
            assetUrlPrefix: '/assets',
          },
        } as any,
        createMockLogger() as any
      )

      await server.init()
      await server.start()

      const address = server.server.address()
      assert.ok(address && typeof address === 'object')
      const origin = `http://127.0.0.1:${address.port}`

      const response = await fetch(`${origin}/reaper/uploads/evil.txt`, {
        method: 'PUT',
        headers: { connection: 'close' },
        body: Buffer.from('attacker-controlled'),
      })

      assert.equal(response.status, 403)
    })

    test('rejects unsigned asset reads', async () => {
      const signer = createSigner()
      pikkuState(null, 'package', 'singletonServices', {
        ...pikkuState(null, 'package', 'singletonServices'),
        content: signer,
      })

      server = new PikkuNodeHTTPServer(
        {
          hostname: '127.0.0.1',
          port: 0,
          content: {
            localFileUploadPath: tmpDir,
            uploadUrlPrefix: '/reaper',
            assetUrlPrefix: '/assets',
          },
        } as any,
        createMockLogger() as any
      )

      await server.init()
      await server.start()

      const address = server.server.address()
      assert.ok(address && typeof address === 'object')
      const origin = `http://127.0.0.1:${address.port}`

      const signedUpload = await createSignedAssetUrl({
        origin,
        path: '/reaper/uploads/hello.txt',
        signer,
      })
      const uploadResponse = await fetch(signedUpload, {
        method: 'PUT',
        headers: {
          connection: 'close',
        },
        body: Buffer.from('hello world'),
      })

      assert.equal(uploadResponse.status, 200)

      const assetResponse = await fetch(`${origin}/assets/uploads/hello.txt`, {
        headers: {
          connection: 'close',
        },
      })

      assert.equal(assetResponse.status, 403)
      assert.equal(await assetResponse.text(), 'Signed URL required')
    })

    test('serves assets for a valid signed URL', async () => {
      const signer = createSigner()
      pikkuState(null, 'package', 'singletonServices', {
        ...pikkuState(null, 'package', 'singletonServices'),
        content: signer,
      })

      server = new PikkuNodeHTTPServer(
        {
          hostname: '127.0.0.1',
          port: 0,
          content: {
            localFileUploadPath: tmpDir,
            uploadUrlPrefix: '/reaper',
            assetUrlPrefix: '/assets',
          },
        } as any,
        createMockLogger() as any
      )

      await server.init()
      await server.start()

      const address = server.server.address()
      assert.ok(address && typeof address === 'object')
      const origin = `http://127.0.0.1:${address.port}`

      const signedUpload = await createSignedAssetUrl({
        origin,
        path: '/reaper/uploads/hello.txt',
        signer,
      })
      const uploadResponse = await fetch(signedUpload, {
        method: 'PUT',
        headers: {
          connection: 'close',
        },
        body: Buffer.from('hello world'),
      })

      assert.equal(uploadResponse.status, 200)

      const signedAssetUrl = await createSignedAssetUrl({
        origin,
        signer,
        notBefore: Date.now() - 1_000,
      })

      const assetResponse = await fetch(signedAssetUrl, {
        headers: {
          connection: 'close',
        },
      })

      assert.equal(assetResponse.status, 200)
      assert.equal(await assetResponse.text(), 'hello world')
    })

    test('rejects signed asset reads with a tampered signature window', async () => {
      const signer = createSigner()
      pikkuState(null, 'package', 'singletonServices', {
        ...pikkuState(null, 'package', 'singletonServices'),
        content: signer,
      })

      server = new PikkuNodeHTTPServer(
        {
          hostname: '127.0.0.1',
          port: 0,
          content: {
            localFileUploadPath: tmpDir,
            uploadUrlPrefix: '/reaper',
            assetUrlPrefix: '/assets',
          },
        } as any,
        createMockLogger() as any
      )

      await server.init()
      await server.start()

      const address = server.server.address()
      assert.ok(address && typeof address === 'object')
      const origin = `http://127.0.0.1:${address.port}`

      const signedUpload = await createSignedAssetUrl({
        origin,
        path: '/reaper/uploads/hello.txt',
        signer,
      })
      const uploadResponse = await fetch(signedUpload, {
        method: 'PUT',
        headers: {
          connection: 'close',
        },
        body: Buffer.from('hello world'),
      })

      assert.equal(uploadResponse.status, 200)

      const signedAssetUrl = await createSignedAssetUrl({
        origin,
        signer,
        notBefore: Date.now() - 1_000,
      })
      signedAssetUrl.searchParams.set('expiresAt', String(Date.now() + 120_000))

      const assetResponse = await fetch(signedAssetUrl, {
        headers: {
          connection: 'close',
        },
      })

      assert.equal(assetResponse.status, 403)
      assert.equal(await assetResponse.text(), 'Invalid signed URL')
    })
  }
)

describe(
  'PikkuNodeHTTPServer signed asset verification',
  { concurrency: false },
  () => {
    const contentConfig = {
      localFileUploadPath: join(tmpdir(), 'pikku-signed-asset-verification'),
      uploadUrlPrefix: '/reaper',
      assetUrlPrefix: '/assets',
      server: 'http://127.0.0.1:3000',
    }

    beforeEach(() => {
      resetPikkuState()
      pikkuState(null, 'package', 'singletonServices', {
        schema: {
          compileSchema: async () => {},
          getSchemaNames: () => new Set<string>(),
        },
      } as any)
    })

    const createServer = (localContent?: LocalContent) =>
      new PikkuNodeHTTPServer(
        { hostname: '127.0.0.1', port: 0, content: contentConfig } as any,
        createMockLogger() as any,
        localContent ? { localContent } : {}
      )

    const validate = (
      server: PikkuNodeHTTPServer,
      url: string | URL
    ): Promise<{ ok: true } | { ok: false; status: number; body: string }> =>
      (server as any).validateSignedAssetRequest(new URL(url))

    test('rejects a signed URL whose path was swapped to another key', async () => {
      const signer = createSigner()
      const signed = await signer.signContentKey({
        bucket: 'public',
        contentKey: 'thumbnail.png',
        dateLessThan: new Date(Date.now() + 60_000),
      })

      const tampered = new URL(signed)
      tampered.pathname = '/assets/private/passport-scan.png'

      const result = await validate(createServer(signer), tampered)
      assert.equal(
        result.ok,
        false,
        'a signature for one key must not authorize another key'
      )
      assert.equal(result.ok === false && result.status, 403)
    })

    test('accepts the URL for the key it was signed for', async () => {
      const signer = createSigner()
      const signed = await signer.signContentKey({
        bucket: 'public',
        contentKey: 'thumbnail.png',
        dateLessThan: new Date(Date.now() + 60_000),
        dateGreaterThan: new Date(Date.now() - 1_000),
      })

      const result = await validate(createServer(signer), signed)
      assert.equal(result.ok, true)
    })

    test('accepts nested keys and keys needing url encoding', async () => {
      const signer = createSigner()
      const server = createServer(signer)

      for (const contentKey of [
        'nested/deep/thumbnail.png',
        'nested/deep/my file (1).png',
        'reports/2024 Q1 & Q2.pdf',
      ]) {
        const signed = await signer.signContentKey({
          bucket: 'public',
          contentKey,
          dateLessThan: new Date(Date.now() + 60_000),
        })
        const result = await validate(server, signed)
        assert.equal(result.ok, true, `expected ${contentKey} to verify`)
      }
    })

    test('rejects an expired signed URL', async () => {
      const signer = createSigner()
      const signed = await signer.signContentKey({
        bucket: 'public',
        contentKey: 'thumbnail.png',
        dateLessThan: new Date(Date.now() - 1_000),
      })

      const result = await validate(createServer(signer), signed)
      assert.equal(result.ok, false)
      assert.equal(result.ok === false && result.status, 403)
    })

    test('rejects a signed URL that is not yet valid', async () => {
      const signer = createSigner()
      const signed = await signer.signContentKey({
        bucket: 'public',
        contentKey: 'thumbnail.png',
        dateLessThan: new Date(Date.now() + 120_000),
        dateGreaterThan: new Date(Date.now() + 60_000),
      })

      const result = await validate(createServer(signer), signed)
      assert.equal(result.ok, false)
      assert.equal(result.ok === false && result.status, 403)
    })

    test('rejects signature params when no signing key is available', async () => {
      const signer = createSigner()
      const signed = await signer.signContentKey({
        bucket: 'public',
        contentKey: 'thumbnail.png',
        dateLessThan: new Date(Date.now() + 60_000),
      })

      const result = await validate(createServer(), signed)
      assert.equal(
        result.ok,
        false,
        'a request that cannot be verified must never be accepted'
      )
      assert.equal(result.ok === false && result.status, 403)
    })

    test('rejects forged timestamps when no signing key is available', async () => {
      const forged = new URL('http://127.0.0.1:3000/assets/private/secret.png')
      forged.searchParams.set('signedAt', '0')
      forged.searchParams.set('expiresAt', '99999999999999')

      const result = await validate(createServer(), forged)
      assert.equal(result.ok, false)
      assert.equal(result.ok === false && result.status, 403)
    })

    test('falls back to the content service in singleton services', async () => {
      const signer = createSigner()
      pikkuState(null, 'package', 'singletonServices', {
        ...pikkuState(null, 'package', 'singletonServices'),
        content: signer,
      })

      const signed = await signer.signContentKey({
        bucket: 'public',
        contentKey: 'thumbnail.png',
        dateLessThan: new Date(Date.now() + 60_000),
      })

      const result = await validate(createServer(), signed)
      assert.equal(result.ok, true)
    })
  }
)

// A GET is refused by the MCP transport before it considers sessions at all,
// so this marker holds whatever the session configuration is. The normal pikku
// pipeline never emits a JSON-RPC envelope, which is what makes it usable as
// proof that a path did — or did not — reach the handler.
const MCP_HANDLER_MARKER = '"code":-32000,"message":"Method not allowed."'

describe('PikkuNodeHTTPServer MCP mounting', { concurrency: false }, () => {
  let server: PikkuNodeHTTPServer | undefined

  beforeEach(() => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', {
      schema: {
        compileSchema: async () => {},
        getSchemaNames: () => new Set<string>(),
      },
    } as any)
  })

  afterEach(async () => {
    if (server) {
      await server.stop()
      server = undefined
    }
  })

  const startServer = async (
    options?: ConstructorParameters<typeof PikkuNodeHTTPServer>[2],
    logger = createMockLogger()
  ) => {
    server = new PikkuNodeHTTPServer(
      { hostname: '127.0.0.1', port: 0 } as any,
      logger as any,
      options
    )
    await server.init()
    await server.start()
    const address = server.server.address()
    assert.ok(address && typeof address === 'object')
    return `http://127.0.0.1:${address.port}`
  }

  const getMcp = (origin: string) =>
    fetch(`${origin}/mcp`, { headers: { connection: 'close' } })

  test('does not mount /mcp when mcpJson is absent', async () => {
    const origin = await startServer()
    const response = await getMcp(origin)
    assert.equal(
      (await response.text()).includes(MCP_HANDLER_MARKER),
      false,
      '/mcp should not be handled by the MCP server when mcpJson is absent'
    )
  })

  test('does not mount /mcp when mcpJson has no tools, resources, or prompts', async () => {
    const origin = await startServer({
      mcpJson: { tools: [], resources: [], prompts: [] },
    })
    const response = await getMcp(origin)
    assert.equal(
      (await response.text()).includes(MCP_HANDLER_MARKER),
      false,
      'empty mcpJson should not mount the MCP server'
    )
  })

  test('mounts /mcp when mcpJson declares at least one tool', async () => {
    const { logger, infos } = createCapturingLogger()
    const origin = await startServer(
      { mcpJson: { tools: [{ name: 'echo' }] } },
      logger
    )

    const response = await getMcp(origin)
    // A GET to /mcp is handled by the MCP server, which refuses the method —
    // proving the request was routed to the mounted handler rather than the
    // normal pikku pipeline.
    assert.equal(response.status, 405)
    assert.equal((await response.text()).includes(MCP_HANDLER_MARKER), true)
    assert.ok(
      infos.some((msg) => msg.includes('MCP mounted at /mcp')),
      'expected a log line confirming the mount'
    )
  })

  test('mounts the MCP server at a configurable path', async () => {
    const { logger, infos } = createCapturingLogger()
    const origin = await startServer(
      { mcpJson: { tools: [{ name: 'echo' }] }, mcpPath: '/api/mcp' },
      logger
    )

    const mounted = await fetch(`${origin}/api/mcp`, {
      headers: { connection: 'close' },
    })
    assert.equal(mounted.status, 405)
    assert.equal((await mounted.text()).includes(MCP_HANDLER_MARKER), true)
    assert.ok(
      infos.some((msg) => msg.includes('MCP mounted at /api/mcp')),
      'expected a log line confirming the configured mount path'
    )

    const defaultPath = await fetch(`${origin}/mcp`, {
      headers: { connection: 'close' },
    })
    assert.equal(
      (await defaultPath.text()).includes(MCP_HANDLER_MARKER),
      false,
      'the default /mcp path must not be served when a custom path is set'
    )
  })

  test('a surface is mounted beside the default endpoint', async () => {
    const { logger, infos } = createCapturingLogger()
    const origin = await startServer(
      {
        mcpJson: { tools: [{ name: 'echo' }] },
        mcpSurfaces: [
          {
            mcpJson: { tools: [{ name: 'ext:goodbye' }] },
            mcpPath: '/mcp/ext',
          },
        ],
      },
      logger
    )

    for (const path of ['/mcp', '/mcp/ext']) {
      const response = await fetch(`${origin}${path}`, {
        headers: { connection: 'close' },
      })
      assert.equal(response.status, 405, `${path} should reach an MCP server`)
      assert.equal((await response.text()).includes(MCP_HANDLER_MARKER), true)
    }

    assert.ok(infos.some((msg) => msg.includes('MCP mounted at /mcp')))
    assert.ok(infos.some((msg) => msg.includes('MCP mounted at /mcp/ext')))
  })

  test('a surface nested under another endpoint is not swallowed by it', async () => {
    // `/mcp` claims everything under `/mcp/`, so without ordering by path the
    // default endpoint answers `/mcp/ext` and the surface's tools are
    // unreachable — the connector deploys and lists the wrong tools.
    const origin = await startServer({
      mcpJson: { tools: [{ name: 'echo' }] },
      mcpSurfaces: [
        { mcpJson: { tools: [{ name: 'ext:goodbye' }] }, mcpPath: '/mcp/ext' },
      ],
    })

    const listTools = async (path: string) => {
      const response = await fetch(`${origin}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          connection: 'close',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        }),
      })
      return await response.text()
    }

    const surface = await listTools('/mcp/ext')
    assert.ok(
      surface.includes('ext:goodbye'),
      `/mcp/ext must list its own tool, got: ${surface.slice(0, 300)}`
    )
    assert.equal(
      surface.includes('"echo"'),
      false,
      "/mcp/ext must not list the default endpoint's tools"
    )
  })

  test('the path-less discovery document describes the default endpoint', async () => {
    // Every endpoint claims the bare well-known route, so without deciding it
    // explicitly the answer turns on mount order and a client probing it is
    // told about whichever surface happened to sort first.
    const origin = await startServer({
      mcpJson: { tools: [{ name: 'echo' }] },
      mcpSurfaces: [
        { mcpJson: { tools: [{ name: 'ext:goodbye' }] }, mcpPath: '/mcp/ext' },
      ],
    })

    const response = await fetch(
      `${origin}/.well-known/oauth-protected-resource`,
      { headers: { connection: 'close' } }
    )
    assert.equal(response.status, 200)
    const { resource } = (await response.json()) as { resource: string }
    assert.equal(
      new URL(resource).pathname,
      '/mcp',
      'the path-less document must describe the default endpoint, not a surface'
    )
  })

  test('a surface serves its own path-aware discovery document', async () => {
    const origin = await startServer({
      mcpJson: { tools: [{ name: 'echo' }] },
      mcpSurfaces: [
        { mcpJson: { tools: [{ name: 'ext:goodbye' }] }, mcpPath: '/mcp/ext' },
      ],
    })

    const response = await fetch(
      `${origin}/.well-known/oauth-protected-resource/mcp/ext`,
      { headers: { connection: 'close' } }
    )
    assert.equal(response.status, 200)
    const { resource } = (await response.json()) as { resource: string }
    assert.equal(new URL(resource).pathname, '/mcp/ext')
  })

  test('does not route /mcp-prefixed paths to the MCP handler', async () => {
    const origin = await startServer({ mcpJson: { tools: [{ name: 'echo' }] } })
    const response = await fetch(`${origin}/mcpfoo`, {
      headers: { connection: 'close' },
    })
    const body = await response.text()
    // The MCP handler answers an unmatched path with an empty-body 404; the
    // normal pikku pipeline always returns a JSON body. A non-empty body proves
    // /mcpfoo was NOT diverted to the MCP handler.
    assert.equal(body.includes(MCP_HANDLER_MARKER), false)
    assert.notEqual(body, '', '/mcpfoo must not be routed to the MCP handler')
  })

  test('logs a warning and serves normally when MCP mounting fails', async () => {
    const { logger, warnings } = createCapturingLogger()
    // A null entry makes the registry throw while reading `tool.name`, which
    // exercises the catch branch in initMCP.
    const origin = await startServer(
      { mcpJson: { tools: [null] } as any },
      logger
    )

    assert.ok(
      warnings.some((msg) => msg.includes('MCP could not be mounted')),
      'expected a warning when the MCP server fails to initialize'
    )

    const response = await getMcp(origin)
    assert.equal(
      (await response.text()).includes(MCP_HANDLER_MARKER),
      false,
      'a failed mount must not leave a partial /mcp handler installed'
    )
  })
})

describe('PikkuNodeHTTPServer shutdown', { concurrency: false }, () => {
  const runShutdown = async (hooks: {
    beforeStop?: () => void | Promise<void>
    afterStop?: () => void | Promise<void>
  }) => {
    const errors: string[] = []
    const logger = {
      ...createMockLogger(),
      error: (msg: string | Error) => errors.push(String(msg)),
    }
    const server = new PikkuNodeHTTPServer(
      { port: 0, hostname: '127.0.0.1' },
      logger as any
    )
    await server.init()
    await server.start()

    const realExit = process.exit
    const before = {
      SIGTERM: process.listeners('SIGTERM'),
      SIGINT: process.listeners('SIGINT'),
    }
    const exited = new Promise<void>((resolve) => {
      // The shutdown ends in process.exit, which would take the test runner
      // with it; swapping it out is the only way to observe what ran first.
      process.exit = (() => {
        resolve()
      }) as never
    })
    try {
      server.enableExitOnSignals(hooks)
      process.emit('SIGTERM' as never)
      await exited
    } finally {
      process.exit = realExit
      for (const sig of ['SIGTERM', 'SIGINT'] as const) {
        for (const l of process.listeners(sig)) {
          if (!before[sig].includes(l)) process.off(sig, l)
        }
      }
      await server.stop()
    }
    return { errors, listening: server.server.listening }
  }

  test('an open WebSocket does not hold the shutdown', async () => {
    const server = new PikkuNodeHTTPServer(
      { port: 0, hostname: '127.0.0.1', shutdownGracePeriodMs: 100 },
      createMockLogger() as any
    )
    await server.init()
    await server.start()
    server.server.on('upgrade', (_request, socket) => {
      socket.on('error', () => {})
      socket.write('HTTP/1.1 101 Switching Protocols\r\n\r\n')
    })
    const { port } = server.server.address() as AddressInfo
    const client = connect(port, '127.0.0.1')
    client.on('error', () => {})
    client.write(
      'GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'
    )
    await once(client, 'data')
    const closed = once(client, 'close')
    const started = Date.now()
    await server.stop()
    await closed
    assert.ok(Date.now() - started < 2_000)
  })

  test('a rejected beforeStop does not skip the server stop', async () => {
    const { errors, listening } = await runShutdown({
      beforeStop: async () => {
        throw new Error('beforeStop exploded')
      },
    })

    assert.equal(
      listening,
      false,
      'a hook that throws must not leave the socket open'
    )
    assert.ok(errors.some((e) => /beforeStop failed during shutdown/.test(e)))
  })

  test('a rejected beforeStop does not skip afterStop', async () => {
    let afterStopRan = false
    const { errors } = await runShutdown({
      beforeStop: async () => {
        throw new Error('beforeStop exploded')
      },
      afterStop: async () => {
        afterStopRan = true
      },
    })

    assert.ok(afterStopRan, 'afterStop owes the app its teardown either way')
    assert.ok(errors.some((e) => /beforeStop failed during shutdown/.test(e)))
  })

  test('a rejected afterStop is logged rather than thrown', async () => {
    const { errors, listening } = await runShutdown({
      afterStop: async () => {
        throw new Error('afterStop exploded')
      },
    })

    assert.equal(listening, false)
    assert.ok(errors.some((e) => /afterStop failed during shutdown/.test(e)))
  })

  test('a second SIGTERM mid-shutdown neither restarts nor abandons it', async () => {
    const events: string[] = []
    const { errors } = await runShutdown({
      beforeStop: async () => {
        events.push('beforeStop:start')
        process.emit('SIGTERM' as never)
        process.emit('SIGINT' as never)
        await new Promise((resolve) => setTimeout(resolve, 20))
        events.push('beforeStop:end')
      },
      afterStop: async () => {
        events.push('afterStop')
      },
    })

    assert.deepEqual(events, [
      'beforeStop:start',
      'beforeStop:end',
      'afterStop',
    ])
    assert.deepEqual(errors, [])
  })
})
