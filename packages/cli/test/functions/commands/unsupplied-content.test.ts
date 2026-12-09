import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { unsuppliedContentWarning } from '../../../src/functions/commands/deploy-backends.js'

const content = { uploadUrlPrefix: '/upload', assetUrlPrefix: '/assets' }

describe('unsuppliedContentWarning', () => {
  test('a provider that builds the content service has nothing to warn about', () => {
    assert.equal(
      unsuppliedContentWarning(
        { name: 'standalone', buildsLocalContent: true },
        content,
        undefined
      ),
      undefined
    )
  })

  test('configured content with no supplier is named in the warning', () => {
    assert.match(
      unsuppliedContentWarning({ name: 'cloudflare' }, content, []) ?? '',
      /cloudflare does not build the content service/
    )
  })

  test('a platform services module may supply it', () => {
    assert.equal(
      unsuppliedContentWarning({ name: 'cloudflare' }, content, ['./p.ts']),
      undefined
    )
  })

  test('a backend whose functions never require content is not warned', () => {
    assert.equal(
      unsuppliedContentWarning(
        { name: 'cloudflare' },
        content,
        undefined,
        false
      ),
      undefined
    )
  })

  test('a project with no content is not warned', () => {
    assert.equal(
      unsuppliedContentWarning({ name: 'cloudflare' }, undefined, undefined),
      undefined
    )
  })
})
