import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { inspect } from 'node:util'

import {
  LocalContent,
  signedContentPath,
} from '../../src/services/local-content.js'

const createLogger = () =>
  ({
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
    setLevel: () => {},
  }) as any

const config = {
  localFileUploadPath: '/tmp/uploads',
  uploadUrlPrefix: '/reaper',
  assetUrlPrefix: '/assets',
}

const signer = (key = 'test-content-signing-key-0123456789abcdef') =>
  new LocalContent(config, createLogger(), key)

const signedURL = async (
  content: LocalContent,
  contentKey = 'user-1.png',
  dateGreaterThan?: Date
) =>
  new URL(
    await content.signContentKey({
      bucket: 'avatars',
      contentKey,
      dateLessThan: new Date(Date.now() + 120_000),
      dateGreaterThan,
    }),
    'http://pikku.local'
  )

describe('LocalContent signing', () => {
  test('a changed path, window or signature is refused', async () => {
    const content = signer()
    const signed = await signedURL(
      content,
      'user-1.png',
      new Date(Date.now() - 1_000)
    )
    assert.deepEqual(content.verifySignedURL(signed), { ok: true })

    const changes: Array<(url: URL) => void> = [
      (url) => (url.pathname = '/assets/avatars/user-2.png'),
      (url) => url.searchParams.set('expiresAt', '99999999999999'),
      (url) => url.searchParams.set('notBefore', '0'),
      (url) => url.searchParams.delete('notBefore'),
      (url) => url.searchParams.set('signature', 'forged'),
      (url) => url.searchParams.delete('signature'),
    ]
    for (const change of changes) {
      const url = new URL(signed)
      change(url)
      assert.equal(content.verifySignedURL(url).ok, false, url.toString())
    }
  })

  test('the same key keeps links valid and another key refuses them', async () => {
    const key = 'a-persistent-content-signing-key-0123456789'
    const signed = await signedURL(signer(key))
    assert.equal(signer(key).verifySignedURL(signed).ok, true)
    assert.equal(signer().verifySignedURL(signed).ok, false)
  })

  test('the signing key cannot be read off the service', () => {
    const key = 'a-hidden-content-signing-key-0123456789'
    assert.ok(!inspect(signer(key), { depth: 5 }).includes(key))
  })

  test('refuses to construct without a strong signing key', () => {
    for (const key of [undefined, '', 'short', ' '.repeat(32), 123]) {
      assert.throws(
        () => new LocalContent(config, createLogger(), key as string),
        /PIKKU_CONTENT_SIGNING_KEY/
      )
    }
  })
})

describe('signedContentPath', () => {
  test('strips the origin and query, and decodes the path', () => {
    assert.equal(
      signedContentPath('http://localhost:3000/assets/a/b%20c.png?x=1'),
      '/assets/a/b c.png'
    )
    assert.equal(signedContentPath('/assets/a/b%20c.png'), '/assets/a/b c.png')
  })

  test('is stable for a malformed percent escape', () => {
    assert.equal(signedContentPath('/assets/100%.png'), '/assets/100%.png')
  })
})
