import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { pikkuHarnessReference } from '../src/harness.js'
import { readReferences } from '../src/engine/references.js'

const made: string[] = []
after(() =>
  Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true })))
)

const project = async (files: Record<string, unknown>) => {
  const root = await mkdtemp(join(tmpdir(), 'references-'))
  made.push(root)
  for (const [path, value] of Object.entries(files)) {
    const file = join(root, 'artifacts/references', path)
    await mkdir(join(file, '..'), { recursive: true })
    await writeFile(
      file,
      typeof value === 'string' ? value : JSON.stringify(value)
    )
  }
  return root
}

const manifest = (id: string, kind: string) => ({
  version: 1,
  id,
  kind,
  input: { url: 'https://example.test' },
  source: { at: '2026-12-08T10:00:00Z' },
  parts: ['page:/'],
})

describe('references', () => {
  test('a project has as many references as it has manifests, two of one kind among them', async () => {
    const root = await project({
      'shop/reference.json': manifest('shop', 'website'),
      'blog/reference.json': manifest('blog', 'website'),
      'code/reference.json': manifest('code', 'codebase'),
    })
    assert.deepEqual(
      (await readReferences(root)).map((r) => [r.id, r.kind]),
      [
        ['blog', 'website'],
        ['code', 'codebase'],
        ['shop', 'website'],
      ]
    )
  })

  test('a folder without a manifest, or with a broken or borrowed one, is not a reference', async () => {
    const root = await project({
      'screens/home.png': 'x',
      'broken/reference.json': '{',
      'renamed/reference.json': manifest('shop', 'website'),
      'old/reference.json': { ...manifest('old', 'website'), version: 2 },
    })
    assert.deepEqual(await readReferences(root), [])
  })

  test('a project with no references folder has none', async () => {
    assert.deepEqual(await readReferences(await project({})), [])
  })

  test('a declaration is kept as written, its gather a function', () => {
    const gather = async () => manifest('site', 'website') as never
    const website = pikkuHarnessReference({
      name: 'website',
      description: 'A live website',
      input: {},
      gather,
      skill: 'pikku-site-archaeology',
    })
    assert.equal(website.gather, gather)
    assert.equal(website.compare, undefined)
  })
})
