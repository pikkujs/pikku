import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resourceId, selected } from '../src/research.js'

const links = ['https://design.example/file/']

test('a project link selects one resource and projects approved fields only', async () => {
  assert.equal(
    resourceId(links, links[0] + 'doc_1/example?private=omit'),
    'doc_1'
  )
  const values = await selected(
    Response.json({
      pages: [
        { name: 'Overview', private: 'do not pass' },
        { name: 'fake-secret' },
        { name: { full: 'not selected' } },
      ],
    }),
    [['pages', 'name']],
    'fake-secret'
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
    await assert.rejects(selected(response, [['pages', 'name']], 'fake-secret'))
  }
})
