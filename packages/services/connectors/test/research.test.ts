import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resourceId, type OAuthClient } from '../src/index.js'
import { readResource } from '../src/research.js'

const links = ['https://design.example/file/']
const source = {
  organizationId: 'org',
  projectId: 'p',
  credential: 'design',
  scopes: ['read'],
  id: 'c',
  read: async () => 'fake-secret',
}
const client = {
  credential: { name: 'design' },
  scopes: ['read'],
  research: {
    links,
    url: 'https://api.example/items/{id}',
    fields: [['pages', 'name']],
  },
} as OAuthClient

test('a project link selects one resource on the fixed origin and projects approved fields only', async () => {
  const values = await readResource(
    client,
    source,
    'run',
    links[0] + 'doc_1/example?private=omit',
    async (url, init) => {
      assert.equal(url, 'https://api.example/items/doc_1')
      assert.equal(init.redirect, 'error')
      assert.equal(init.method, 'GET')
      return Response.json({
        pages: [
          { name: 'Overview', private: 'do not pass' },
          { name: 'fake-secret' },
          { name: { full: 'not selected' } },
        ],
      })
    }
  )
  assert.deepEqual(values, ['Overview'])
  for (const link of [
    'https://design.example.evil/file/a',
    'https://design.example/file/%2f..',
    'https://user@design.example/file/a',
    'https://design.example/page/a',
    '',
  ]) {
    assert.throws(() => resourceId(links, link))
  }
})

test('connector errors, oversized responses and empty results never become evidence', async () => {
  for (const response of [
    Response.json({ error: 'secret' }, { status: 400 }),
    Response.json({}),
    new Response('x'.repeat(4_000_001)),
  ]) {
    await assert.rejects(
      readResource(
        client,
        source,
        'run',
        links[0] + 'doc',
        async () => response
      ),
      /Could not read the selected resource/
    )
  }
})
