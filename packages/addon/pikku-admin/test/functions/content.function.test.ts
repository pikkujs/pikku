import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { LocalContent } from '@pikku/core/services/local-content'
import type {
  ContentService,
  ContentVisibility,
  JWTService,
  Logger,
} from '@pikku/core/services'

import { contentDeleteFile } from '../../src/functions/content-delete-file.function.js'
import { contentDeleteFolder } from '../../src/functions/content-delete-folder.function.js'
import { contentDownloadUrl } from '../../src/functions/content-download-url.function.js'
import { contentListBuckets } from '../../src/functions/content-list-buckets.function.js'
import { contentListFolder } from '../../src/functions/content-list-folder.function.js'

const PROJECT_CONFIG = JSON.stringify({
  content: { sizeLimit: '10mb', buckets: ['files', 'avatars'] },
  backends: {
    api: { filter: {}, content: { buckets: ['files'] } },
    worker: { filter: {} },
  },
})

const metaServiceFor = (files: Record<string, string>) =>
  ({
    readProjectFile: async (path: string) => files[path] ?? null,
  }) as never

const silent = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
} as unknown as Logger

const jwt = { encode: async () => 'signed' } as unknown as JWTService

/** `func` is typed to allow `void`; every call here returns a value. */
const run = async <T>(pending: Promise<T | void>): Promise<T> => {
  const result = await pending
  assert.ok(result)
  return result
}

let root: string
let content: ContentService

const put = (bucket: string, key: string, visibility: ContentVisibility) =>
  content.writeFile({
    bucket,
    key,
    visibility,
    stream: Readable.from([Buffer.from('x')]),
  })

const services = (overrides: Record<string, unknown> = {}) =>
  ({
    content,
    metaService: metaServiceFor({ 'pikku.config.json': PROJECT_CONFIG }),
    ...overrides,
  }) as never

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'admin-content-'))
  content = new LocalContent(
    {
      localFileUploadPath: root,
      uploadUrlPrefix: '/upload',
      assetUrlPrefix: '/content',
      server: 'http://localhost:3000',
    },
    silent,
    jwt
  )
  await put('files', 'readme.txt', 'private')
  await put('files', 'reports/2026/march.pdf', 'private')
  await put('files', 'reports/april.pdf', 'public')
  await put('files', 'logo.png', 'public')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('contentListBuckets', () => {
  test('lists the declared buckets with their backends and file counts', async () => {
    const result = await run(
      contentListBuckets.func(services(), null, {} as never)
    )
    assert.equal(result.available, true)
    assert.equal(result.configKnown, true)
    assert.equal(result.sizeLimit, '10mb')
    const [files, avatars] = result.buckets
    assert.equal(typeof files!.lastModified, 'string')
    assert.ok(!Number.isNaN(Date.parse(files!.lastModified!)))
    assert.deepEqual(result.buckets, [
      {
        name: 'files',
        backends: ['api'],
        reachable: true,
        problem: null,
        files: 4,
        publicFiles: 2,
        totalSize: 4,
        lastModified: files!.lastModified,
      },
      {
        name: 'avatars',
        backends: [],
        reachable: true,
        problem: null,
        files: 0,
        publicFiles: 0,
        totalSize: 0,
        lastModified: null,
      },
    ])
    assert.equal(avatars!.name, 'avatars')
  })

  test('finds the config from a backend-scoped metadata tree', async () => {
    const result = await run(
      contentListBuckets.func(
        services({
          metaService: metaServiceFor({
            '../../pikku.config.json': PROJECT_CONFIG,
          }),
        }),
        null,
        {} as never
      )
    )
    assert.equal(result.configKnown, true)
    assert.deepEqual(
      result.buckets.map((bucket) => bucket.name),
      ['files', 'avatars']
    )
  })

  test('a store that refuses a bucket marks it unreachable instead of failing', async () => {
    const broken = {
      listFileInfoByPrefix: async () => {
        throw new Error('access denied')
      },
    }
    const result = await run(
      contentListBuckets.func(services({ content: broken }), null, {} as never)
    )
    assert.deepEqual(
      result.buckets.map(({ reachable, problem }) => ({ reachable, problem })),
      [
        { reachable: false, problem: 'access denied' },
        { reachable: false, problem: 'access denied' },
      ]
    )
  })

  test('says the config is unknown rather than claiming no buckets', async () => {
    const result = await run(
      contentListBuckets.func(
        services({ metaService: undefined }),
        null,
        {} as never
      )
    )
    assert.equal(result.configKnown, false)
    assert.deepEqual(result.buckets, [])
  })

  test('no content service is reported, not thrown', async () => {
    const result = await run(
      contentListBuckets.func(
        services({ content: undefined }),
        null,
        {} as never
      )
    )
    assert.equal(result.available, false)
    assert.equal(result.buckets[0]?.reachable, false)
  })
})

describe('contentListFolder', () => {
  test('lists one level across both sides', async () => {
    const result = await run(
      contentListFolder.func(services(), { bucket: 'files' }, {} as never)
    )
    assert.equal(result.prefix, '')
    assert.deepEqual(
      result.folders.map(({ lastModified, ...rest }) => {
        assert.ok(!Number.isNaN(Date.parse(lastModified)))
        return rest
      }),
      [
        {
          name: 'reports',
          prefix: 'reports/',
          files: 2,
          publicFiles: 1,
          size: 2,
        },
      ]
    )
    assert.deepEqual(
      result.files.map(({ lastModified, ...rest }) => {
        assert.ok(!Number.isNaN(Date.parse(lastModified)))
        return rest
      }),
      [
        {
          name: 'logo.png',
          key: 'logo.png',
          visibility: 'public',
          size: 1,
          contentType: 'image/png',
        },
        {
          name: 'readme.txt',
          key: 'readme.txt',
          visibility: 'private',
          size: 1,
          contentType: 'text/plain',
        },
      ]
    )
  })

  test('lists inside a folder, with or without the trailing slash', async () => {
    const result = await run(
      contentListFolder.func(
        services(),
        { bucket: 'files', prefix: 'reports' },
        {} as never
      )
    )
    assert.equal(result.prefix, 'reports/')
    assert.deepEqual(
      result.folders.map(({ lastModified: _, ...rest }) => rest),
      [
        {
          name: '2026',
          prefix: 'reports/2026/',
          files: 1,
          publicFiles: 0,
          size: 1,
        },
      ]
    )
    assert.deepEqual(
      result.files.map(({ lastModified: _, ...rest }) => rest),
      [
        {
          name: 'april.pdf',
          key: 'reports/april.pdf',
          visibility: 'public',
          size: 1,
          contentType: 'application/pdf',
        },
      ]
    )
  })

  test('one side only when asked', async () => {
    const result = await run(
      contentListFolder.func(
        services(),
        { bucket: 'files', visibility: 'public' },
        {} as never
      )
    )
    assert.deepEqual(
      result.files.map((file) => file.key),
      ['logo.png']
    )
  })

  test('refuses a bucket the project does not declare', async () => {
    await assert.rejects(
      contentListFolder.func(services(), { bucket: 'secrets' }, {} as never),
      /not a bucket this project declares/
    )
  })

  test('refuses every bucket when the config cannot be read', async () => {
    await assert.rejects(
      contentListFolder.func(
        services({ metaService: undefined }),
        { bucket: 'files' },
        {} as never
      ),
      /cannot be read here/
    )
  })

  test('refuses without a content service', async () => {
    await assert.rejects(
      contentListFolder.func(
        services({ content: undefined }),
        { bucket: 'files' },
        {} as never
      ),
      /No content service is wired/
    )
  })
})

describe('contentDownloadUrl', () => {
  test('signs a private link for an hour', async () => {
    const result = await run(
      contentDownloadUrl.func(
        services(),
        { bucket: 'files', key: 'readme.txt' },
        {} as never
      )
    )
    assert.equal(result.expiresInSeconds, 3600)
    assert.match(
      result.url,
      /^http:\/\/localhost:3000\/content\/files\/readme\.txt\?.*signature=signed/
    )
  })

  test('returns the plain public link for the public side', async () => {
    const result = await run(
      contentDownloadUrl.func(
        services(),
        { bucket: 'files', key: 'logo.png', visibility: 'public' },
        {} as never
      )
    )
    assert.deepEqual(result, {
      url: 'http://localhost:3000/content/_public/files/logo.png',
      expiresInSeconds: null,
    })
  })

  test('refuses an undeclared bucket', async () => {
    await assert.rejects(
      contentDownloadUrl.func(
        services(),
        { bucket: 'other', key: 'readme.txt' },
        {} as never
      ),
      /not a bucket this project declares/
    )
  })
})

describe('contentDeleteFile', () => {
  test('deletes one file on its side', async () => {
    const result = await run(
      contentDeleteFile.func(
        services(),
        { bucket: 'files', key: 'logo.png', visibility: 'public' },
        {} as never
      )
    )
    assert.deepEqual(result, { deleted: true })
    assert.deepEqual(await content.listFilesByPrefix('files', '', 'public'), [
      'reports/april.pdf',
    ])
  })

  test('reports false for a file that is not there', async () => {
    const result = await run(
      contentDeleteFile.func(
        services(),
        { bucket: 'files', key: 'missing.txt' },
        {} as never
      )
    )
    assert.deepEqual(result, { deleted: false })
  })

  test('refuses a folder', async () => {
    await assert.rejects(
      contentDeleteFile.func(
        services(),
        { bucket: 'files', key: 'reports/' },
        {} as never
      ),
      /not a folder/
    )
  })

  test('refuses an undeclared bucket', async () => {
    await assert.rejects(
      contentDeleteFile.func(
        services(),
        { bucket: 'other', key: 'readme.txt' },
        {} as never
      ),
      /not a bucket this project declares/
    )
  })
})

describe('contentDeleteFolder', () => {
  test('deletes the folder on both sides and counts what went', async () => {
    const result = await run(
      contentDeleteFolder.func(
        services(),
        { bucket: 'files', prefix: 'reports' },
        {} as never
      )
    )
    assert.deepEqual(result, { deleted: 2 })
    assert.deepEqual(
      [
        ...(await content.listFilesByPrefix('files', '', 'private')),
        ...(await content.listFilesByPrefix('files', '', 'public')),
      ],
      ['readme.txt', 'logo.png']
    )
  })

  test('does not reach a sibling that shares the name as a prefix', async () => {
    await put('files', 'reports-old.txt', 'private')
    await contentDeleteFolder.func(
      services(),
      { bucket: 'files', prefix: 'reports/' },
      {} as never
    )
    assert.ok(
      (await content.listFilesByPrefix('files', '', 'private')).includes(
        'reports-old.txt'
      )
    )
  })

  test('refuses the top of a bucket', async () => {
    await assert.rejects(
      contentDeleteFolder.func(
        services(),
        { bucket: 'files', prefix: '/' },
        {} as never
      ),
      /not a folder/
    )
  })
})

describe('content scopes', () => {
  test('reads need admin:content:read and deletes need admin:content:manage', () => {
    for (const func of [
      contentListBuckets,
      contentListFolder,
      contentDownloadUrl,
    ]) {
      assert.deepEqual(func.scopes, ['admin:content:read'])
    }
    for (const func of [contentDeleteFile, contentDeleteFolder]) {
      assert.deepEqual(func.scopes, ['admin:content:manage'])
    }
  })
})

describe('content refusals', () => {
  test('are bad requests, so a caller sees a 400 rather than a server error', async () => {
    const { BadRequestError } = await import('@pikku/core/errors')
    await assert.rejects(
      contentListFolder.func(services(), { bucket: 'other' }, {} as never),
      BadRequestError
    )
    await assert.rejects(
      contentDeleteFolder.func(
        services(),
        { bucket: 'files', prefix: '' },
        {} as never
      ),
      BadRequestError
    )
  })
})
