import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Logger } from '../../src/services/index.js'
import { LocalContent } from '../../src/services/local-content.js'
import { createLocalContentRequestHandler } from '../../src/services/local-content-request-handler.js'

const noopLogger = {
  info: () => {},
  error: () => {},
  warn: () => {},
  debug: () => {},
  trace: () => {},
  setLevel: () => {},
} as unknown as Logger

const signingKey = 'test-content-signing-key-0123456789abcdef'

describe('createLocalContentRequestHandler', () => {
  let tmpDir: string
  let handler: ReturnType<typeof createLocalContentRequestHandler>
  let content: LocalContent

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'pikku-content-handler-'))
    mkdirSync(join(tmpDir, 'private', 'bucket'), { recursive: true })
    writeFileSync(
      join(tmpDir, 'private', 'bucket', 'existing.bin'),
      'already here'
    )

    const config = {
      localFileUploadPath: tmpDir,
      uploadUrlPrefix: '/upload',
      assetUrlPrefix: '/assets',
      sizeLimit: '1mb',
    }
    content = new LocalContent(config, noopLogger, signingKey)
    handler = createLocalContentRequestHandler({
      content: config,
      logger: noopLogger,
      getVerifier: () => content,
    })
  })

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  test('returns null for a path outside both prefixes', async () => {
    const result = await handler(
      new Request('http://localhost/uploadsomething')
    )
    assert.equal(result, null)
  })

  test('returns null for a method neither prefix handles', async () => {
    const result = await handler(
      new Request('http://localhost/upload/bucket/x.bin', { method: 'GET' })
    )
    assert.equal(result, null)
  })

  // Encoded SEPARATORS, not encoded dots. `%2e%2e` never reaches the handler:
  // the URL parser treats it as a double-dot segment and resolves it away, so
  // the path arrives already outside the prefix. `%2f` survives parsing intact
  // and only becomes a separator when the handler decodes it — which is the one
  // way a `..` can still be sitting in the key by the time it is resolved, and
  // therefore the case the guard actually has to catch.
  test('refuses an upload whose key escapes the content directory', async () => {
    writeFileSync(join(tmpDir, '..', 'pikku-handler-secret.txt'), 'secret')
    try {
      // Signed for the escaping path itself, so it clears the signature gate
      // and the path-escape guard is what rejects it.
      const signed = await content.signURL({
        url: '/upload/bucket/..%2f..%2fpikku-handler-secret.txt',
        dateLessThan: new Date(Date.now() + 60_000),
      } as any)
      const response = await handler(
        new Request(`http://localhost${signed}`, {
          method: 'PUT',
          body: 'overwritten',
        })
      )
      assert.equal(response?.status, 400)
      assert.equal(
        readFileSync(join(tmpDir, '..', 'pikku-handler-secret.txt'), 'utf8'),
        'secret'
      )
    } finally {
      rmSync(join(tmpDir, '..', 'pikku-handler-secret.txt'), { force: true })
    }
  })

  test('refuses an asset read whose key escapes the content directory', async () => {
    const response = await handler(
      new Request('http://localhost/assets/bucket/..%2f..%2fanything.txt')
    )
    assert.equal(response?.status, 400)
  })

  test('refuses an unsigned PUT to the upload prefix', async () => {
    const put = await handler(
      new Request('http://localhost/upload/bucket/evil.bin', {
        method: 'PUT',
        body: 'attacker-controlled',
      })
    )
    assert.equal(put?.status, 403, 'an upload URL must be signed like a read')
  })

  test('refuses a PUT whose signature was minted for a different key', async () => {
    const { uploadUrl } = await content.getUploadURL({
      bucket: 'bucket',
      fileKey: 'legit/one.bin',
      contentType: 'application/octet-stream',
    } as any)
    const query = uploadUrl.slice(uploadUrl.indexOf('?'))
    // Same signature, a different target path.
    const put = await handler(
      new Request(`http://localhost/upload/bucket/other.bin${query}`, {
        method: 'PUT',
        body: 'payload',
      })
    )
    assert.equal(put?.status, 403)
  })

  test('round-trips an upload and a signed read', async () => {
    const { uploadUrl } = await content.getUploadURL({
      bucket: 'bucket',
      fileKey: 'round/trip.bin',
      contentType: 'application/octet-stream',
    } as any)
    const put = await handler(
      new Request(`http://localhost${uploadUrl}`, {
        method: 'PUT',
        body: 'payload',
      })
    )
    assert.equal(put?.status, 200)

    const signed = await content.signContentKey({
      bucket: 'bucket',
      contentKey: 'round/trip.bin',
      dateLessThan: new Date(Date.now() + 60_000),
    } as any)
    const get = await handler(new Request(`http://localhost${signed}`))
    assert.equal(get?.status, 200)
    assert.equal(await get!.text(), 'payload')
  })

  test('HEAD returns the length without the body', async () => {
    const signed = await content.signContentKey({
      bucket: 'bucket',
      contentKey: 'existing.bin',
      dateLessThan: new Date(Date.now() + 60_000),
    } as any)
    const response = await handler(
      new Request(`http://localhost${signed}`, { method: 'HEAD' })
    )
    assert.equal(response?.status, 200)
    assert.equal(
      response?.headers.get('content-length'),
      String('already here'.length)
    )
    assert.equal(await response!.text(), '')
  })

  test('refuses a read with no signature at all', async () => {
    const response = await handler(
      new Request('http://localhost/assets/bucket/existing.bin')
    )
    assert.equal(response?.status, 403)
  })

  test('refuses a signature that verifies but names another path', async () => {
    const signed = await content.signContentKey({
      bucket: 'bucket',
      contentKey: 'existing.bin',
      dateLessThan: new Date(Date.now() + 60_000),
    } as any)
    writeFileSync(join(tmpDir, 'private', 'bucket', 'sibling.bin'), 'sibling')
    const query = signed.slice(signed.indexOf('?'))
    const response = await handler(
      new Request(`http://localhost/assets/bucket/sibling.bin${query}`)
    )
    assert.equal(response?.status, 403)
  })

  test('refuses signed reads when nothing can verify them', async () => {
    const unverifiable = createLocalContentRequestHandler({
      content: {
        localFileUploadPath: tmpDir,
        uploadUrlPrefix: '/upload',
        assetUrlPrefix: '/assets',
      },
      logger: noopLogger,
      getVerifier: () => undefined,
    })
    const signed = await content.signContentKey({
      bucket: 'bucket',
      contentKey: 'existing.bin',
      dateLessThan: new Date(Date.now() + 60_000),
    } as any)
    const response = await unverifiable(
      new Request(`http://localhost${signed}`)
    )
    assert.equal(response?.status, 403)
  })

  test('rejects a body over the size limit without writing it', async () => {
    const { uploadUrl } = await content.getUploadURL({
      bucket: 'bucket',
      fileKey: 'big.bin',
      contentType: 'application/octet-stream',
    } as any)
    const response = await handler(
      new Request(`http://localhost${uploadUrl}`, {
        method: 'PUT',
        body: Buffer.alloc(1024 * 1024 + 1),
      })
    )
    assert.equal(response?.status, 413)
    // Abandoning the stream must leave nothing behind — a partial file here
    // would be a truncated asset that later reads would serve as if whole.
    assert.equal(
      existsSync(join(tmpDir, 'private', 'bucket', 'big.bin')),
      false
    )
  })

  describe('a part of a file', () => {
    const ask = async (range?: string, method = 'GET') => {
      const signed = await content.signContentKey({
        bucket: 'bucket',
        contentKey: 'existing.bin',
        dateLessThan: new Date(Date.now() + 60_000),
      })
      const response = await handler(
        new Request(new URL(signed, 'http://localhost'), {
          method,
          headers: range ? { range } : {},
        })
      )
      return {
        status: response!.status,
        range: response!.headers.get('content-range'),
        length: response!.headers.get('content-length'),
        accepts: response!.headers.get('accept-ranges'),
        body: await response!.text(),
      }
    }

    for (const [range, body, said] of [
      ['bytes=0-6', 'already', 'bytes 0-6/12'],
      ['bytes=8-', 'here', 'bytes 8-11/12'],
      ['bytes=-4', 'here', 'bytes 8-11/12'],
      ['bytes=8-999', 'here', 'bytes 8-11/12'],
      ['bytes=-999', 'already here', 'bytes 0-11/12'],
    ] as const) {
      test(`${range} is answered with that part`, async () => {
        assert.deepEqual(await ask(range), {
          status: 206,
          range: said,
          length: String(body.length),
          accepts: 'bytes',
          body,
        })
      })
    }

    for (const range of [
      undefined,
      'bytes=0-1,4-5',
      'bytes=5-2',
      'bytes=-',
      'lines=1-2',
    ]) {
      test(`${range ?? 'no range'} is answered with the whole file`, async () => {
        const { status, body, range: said } = await ask(range)
        assert.deepEqual([status, body, said], [200, 'already here', null])
      })
    }

    test('a part after the end is refused, with the size', async () => {
      for (const range of ['bytes=12-', 'bytes=-0']) {
        const { status, range: said } = await ask(range)
        assert.deepEqual([status, said], [416, 'bytes */12'])
      }
    })

    test('it still needs a signature', async () => {
      const response = await handler(
        new Request('http://localhost/assets/bucket/existing.bin', {
          headers: { range: 'bytes=0-1' },
        })
      )
      assert.equal(response!.status, 403)
    })
  })
})
