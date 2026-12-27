import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { isCloneProject, readSites } from '../../src/lib/page-reference.js'
import { writeReferenceManifest } from '../../../../skills/skills/pikku-site-clone/scripts/site_capture.mjs'

const made: string[] = []
after(() =>
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true }))
)

const project = (files: Record<string, unknown>) => {
  const root = mkdtempSync(join(tmpdir(), 'reference-kind-'))
  made.push(root)
  for (const [path, value] of Object.entries(files)) {
    const file = join(root, 'artifacts/references', path)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, JSON.stringify(value))
  }
  return root
}

describe('which references make a project a website clone', () => {
  test('a website reference does; a codebase or an artifact does not', () => {
    assert.equal(
      isCloneProject(project({ 'a.test/reference.json': { kind: 'website' } })),
      true
    )
    assert.equal(
      isCloneProject(project({ 'code/reference.json': { kind: 'codebase' } })),
      false
    )
    assert.equal(
      isCloneProject(
        project({ 'board/artifact.json': { kind: 'claude-artifact' } })
      ),
      false
    )
  })

  test('a capture from before manifests still does, and an artifact beside a website changes nothing', () => {
    assert.equal(isCloneProject(project({ 'a.test/pages.json': {} })), true)
    const both = project({
      'board/artifact.json': { kind: 'claude-artifact' },
      'a.test/reference.json': { kind: 'website' },
    })
    assert.equal(isCloneProject(both), true)
    assert.deepEqual(
      readSites(both, () => []).map((site) => site.name),
      ['a.test']
    )
  })
})

describe("the capture's manifest", () => {
  test('lists the pages, and a later capture of one page keeps the others', () => {
    const out = join(project({}), 'artifacts/references/www.a.test')
    mkdirSync(out, { recursive: true })
    writeReferenceManifest(out, [
      'https://www.a.test/',
      'https://www.a.test/about|about',
    ])
    writeReferenceManifest(out, ['https://www.a.test/prices'])
    const manifest = JSON.parse(
      readFileSync(join(out, 'reference.json'), 'utf8')
    )
    assert.deepEqual(manifest.parts, ['page:/', 'page:/about', 'page:/prices'])
    assert.deepEqual(
      [manifest.version, manifest.id, manifest.kind, manifest.input],
      [1, 'www.a.test', 'website', { url: 'https://www.a.test/' }]
    )
  })

  test('a capture that is not kept as a reference gets none', () => {
    const out = join(project({}), 'artifacts/compare/mine')
    mkdirSync(out, { recursive: true })
    writeReferenceManifest(out, ['http://localhost:3000/'])
    assert.equal(existsSync(join(out, 'reference.json')), false)
  })
})
