import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  backendForContent,
  largestImageBytes,
  resolveLocalContentConfig,
  resolveStandaloneContent,
} from '../../src/server/local-content-config.js'

const base = {
  appContent: undefined,
  rootContent: undefined,
  backendContent: undefined,
  rootDir: '/app',
  runtimeDir: undefined,
  server: 'http://localhost:4000',
}

describe('resolveLocalContentConfig', () => {
  test('a project that sets nothing gets the defaults', () => {
    assert.deepEqual(resolveLocalContentConfig(base), {
      localFileUploadPath: '/app/.pikku-runtime/content',
      uploadUrlPrefix: '/upload',
      assetUrlPrefix: '/assets',
      server: 'http://localhost:4000',
      sizeLimit: undefined,
    })
  })

  test('the pikku.config.json block is honoured', () => {
    const resolved = resolveLocalContentConfig({
      ...base,
      rootContent: { contentPath: 'files', sizeLimit: '10mb', buckets: ['a'] },
      backendContent: { assetUrlPrefix: '/content' },
    })
    assert.equal(resolved.sizeLimit, '10mb')
    assert.equal(resolved.assetUrlPrefix, '/content')
    assert.equal(resolved.localFileUploadPath, '/app/files')
  })

  test('createConfig wins key by key', () => {
    const resolved = resolveLocalContentConfig({
      ...base,
      appContent: { sizeLimit: '50mb' },
      rootContent: { sizeLimit: '10mb', buckets: ['a'] },
      backendContent: { assetUrlPrefix: '/content' },
    })
    assert.equal(resolved.sizeLimit, '50mb')
    assert.equal(resolved.assetUrlPrefix, '/content')
  })
})

describe('backendForContent', () => {
  const backends = {
    web: { content: { assetUrlPrefix: '/c' } },
    admin: {},
  }
  test('takes the named backend', () => {
    assert.deepEqual(backendForContent(backends, 'web', 'pikku serve'), {
      name: 'web',
      content: { assetUrlPrefix: '/c' },
    })
  })
  test('takes the only backend when none is named', () => {
    assert.deepEqual(
      backendForContent({ web: backends.web }, undefined, 'pikku serve'),
      { name: 'web', content: { assetUrlPrefix: '/c' } }
    )
  })
  test('refuses to guess between several backends', () => {
    assert.throws(
      () => backendForContent(backends, undefined, 'pikku serve'),
      /name one with --backend/
    )
  })
  test('names the declared backends for an unknown one', () => {
    assert.throws(
      () => backendForContent(backends, 'nope', 'pikku serve'),
      /Declared backends: web, admin/
    )
  })
})

describe('the size limit and image fields', () => {
  test('is raised to hold the largest picture a collection takes', () => {
    const three = 3 * 1024 * 1024
    assert.equal(
      resolveLocalContentConfig({ ...base, imageBytes: three }).sizeLimit,
      `${three}b`
    )
  })

  test('stays as the project set it when that already holds the picture', () => {
    assert.equal(
      resolveLocalContentConfig({
        ...base,
        rootContent: { sizeLimit: '10mb', buckets: ['a'] },
        imageBytes: 5 * 1024 * 1024,
      }).sizeLimit,
      '10mb'
    )
    assert.equal(
      resolveLocalContentConfig({ ...base, imageBytes: 1000 }).sizeLimit,
      undefined
    )
  })

  test('largestImageBytes reads the biggest maxBytes of any image field', () => {
    assert.equal(
      largestImageBytes({
        teacher: {
          edit: {
            photo: { input: 'image', maxBytes: 5000000 },
            bio: { input: 'longtext' },
          },
        },
        lesson: {
          edit: { cover: { input: 'image', maxBytes: 200 }, name: true },
        },
        booking: {},
      }),
      5000000
    )
    assert.equal(largestImageBytes(null), 0)
  })
})

describe('resolveStandaloneContent', () => {
  test('a project with no content block gets none', () => {
    assert.equal(
      resolveStandaloneContent({
        rootContent: undefined,
        backendContent: undefined,
      }),
      undefined
    )
  })

  test('the routes come from the backend and the limit from the root', () => {
    assert.deepEqual(
      resolveStandaloneContent({
        rootContent: { buckets: ['docs'], sizeLimit: '10mb' },
        backendContent: { uploadUrlPrefix: '/up' },
      }),
      { uploadUrlPrefix: '/up', assetUrlPrefix: '/assets', sizeLimit: '10mb' }
    )
  })

  test('the limit widens to hold the largest collection image', () => {
    assert.equal(
      resolveStandaloneContent({
        rootContent: { buckets: ['docs'] },
        backendContent: undefined,
        imageBytes: 5_000_000,
      })?.sizeLimit,
      '5000000b'
    )
  })
})
