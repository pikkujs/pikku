import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetPikkuState, setSingletonServices } from '@pikku/core/state'
import { LocalContent } from '@pikku/core/services/local-content'
import type { Logger } from '@pikku/core/services'
import { PikkuBunServer } from '../src/pikku-bun-server.js'

const quiet = () => {}
const logger = {
  info: quiet,
  error: quiet,
  warn: quiet,
  debug: quiet,
  trace: quiet,
  setLevel: quiet,
} as unknown as Logger
const schema = {
  compileSchema: quiet,
  getSchemaNames: () => new Set<string>(),
}
const MiB = 1024 * 1024
/** More than Bun takes by itself. */
const large = 130 * MiB

const received = async (request: Request) => {
  let bytes = 0
  for await (const chunk of request.body!) bytes += chunk.length
  return bytes
}

const serve = async (
  services: Record<string, unknown>,
  config: Record<string, unknown> = {}
) => {
  resetPikkuState()
  setSingletonServices({ logger, schema, ...services } as never)
  const server = new PikkuBunServer(
    { port: 0, hostname: '127.0.0.1', ...config } as never,
    logger
  )
  await server.init()
  await server.start()
  return { server, origin: `http://127.0.0.1:${server.port}` }
}

describe('a content service that answers its own requests', () => {
  let running: Awaited<ReturnType<typeof serve>>

  before(async () => {
    running = await serve({
      content: {
        maxUploadBytes: 200 * MiB,
        handleContentRequest: async (request: Request) => {
          const { pathname } = new URL(request.url)
          if (!pathname.startsWith('/files/')) return null
          if (request.method === 'PUT')
            return new Response(String(await received(request)))
          return new Response(`${pathname} ${request.headers.get('range')}`)
        },
      },
    })
  })
  after(() => running.server.stop())

  test('gets the request as it came', async () => {
    const response = await fetch(`${running.origin}/files/a.mp4`, {
      headers: { range: 'bytes=0-1' },
    })
    assert.equal(await response.text(), '/files/a.mp4 bytes=0-1')
  })

  test('leaves other addresses to the router', async () => {
    const response = await fetch(`${running.origin}/elsewhere`)
    assert.equal(response.status, 404)
  })

  test('takes an upload of the size it allows', async () => {
    const response = await fetch(`${running.origin}/files/large`, {
      method: 'PUT',
      body: new Uint8Array(large),
    })
    assert.equal(await response.text(), String(large))
  })
})

describe('local content with a large size limit', () => {
  let root: string
  let running: Awaited<ReturnType<typeof serve>>
  let content: LocalContent

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'pikku-bun-large-'))
    const config = {
      localFileUploadPath: root,
      uploadUrlPrefix: '/upload',
      assetUrlPrefix: '/assets',
      sizeLimit: '200mb',
    }
    content = new LocalContent(config, logger, 'a-key-only-for-this-test')
    running = await serve({ content }, { content: config })
  })
  after(async () => {
    await running.server.stop()
    rmSync(root, { recursive: true, force: true })
  })

  test('takes an upload over 128 MiB', async () => {
    const { uploadUrl } = await content.getUploadURL({
      bucket: 'bucket',
      fileKey: 'large.bin',
      contentType: 'application/octet-stream',
    })
    const response = await fetch(`${running.origin}${uploadUrl}`, {
      method: 'PUT',
      body: new Uint8Array(large),
    })
    assert.equal(response.status, 200)
    assert.equal(statSync(join(root, 'private/bucket/large.bin')).size, large)
  })
})
