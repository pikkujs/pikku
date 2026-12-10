import { test, afterEach } from 'node:test'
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
import { loadSqliteRuntime } from '@pikku/migrator-sql/sqlite'

import {
  resolveDb,
  migrateAndCodegen,
  seedFromFolder,
} from '../../../src/functions/db/local-db.js'
// @ts-expect-error the capture script is JavaScript
import { writeSeed } from '../../../../skills/skills/pikku-site-clone/scripts/site_capture.mjs'

let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

const TABLES = `CREATE TABLE site_page (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, path TEXT, title TEXT,
  description TEXT, language TEXT, url TEXT
);
CREATE TABLE site_block (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE,
  page_id INTEGER NOT NULL REFERENCES site_page(id), position INTEGER NOT NULL,
  type TEXT NOT NULL, level INTEGER, text TEXT, href TEXT, alt TEXT,
  ordered BOOLEAN, items TEXT, image_key TEXT
);
`

test("a capture's seed folder is what pikku db seed --from accepts, pictures included", async () => {
  root = mkdtempSync(join(tmpdir(), 'site-seed-'))
  mkdirSync(join(root, 'db', 'sqlite'), { recursive: true })
  writeFileSync(join(root, 'db', 'sqlite', '0001-init.sql'), TABLES)
  const ref = join(root, 'artifacts', 'references', 'www.the-site.example')
  mkdirSync(join(ref, 'content', 'pages'), { recursive: true })
  mkdirSync(join(ref, 'pictures'), { recursive: true })
  writeFileSync(join(ref, 'pictures', 'hero.jpg'), 'jpg')
  writeFileSync(
    join(ref, 'content', 'pages', 'about.json'),
    JSON.stringify({
      id: 'about',
      path: '/about',
      url: 'https://www.the-site.example/about',
      title: 'About',
      description: 'Who we are',
      language: 'en',
      blocks: [
        { type: 'heading', level: 1, text: 'About us' },
        { type: 'markdown', markdown: 'We [bake](/bread).' },
        { type: 'list', ordered: false, items: ['a', 'b'] },
        { type: 'link', label: 'Contact', url: '/contact' },
        {
          type: 'image',
          src: 'https://x/hero.jpg',
          alt: 'Hero',
          file: 'hero.jpg',
        },
        {
          type: 'image',
          src: 'https://x/missing.jpg',
          alt: 'Gone',
          file: null,
        },
      ],
    })
  )
  const index = [{ id: 'about', file: 'content/pages/about.json' }]
  const counts = writeSeed(ref, index)
  assert.deepEqual(counts, { pages: 1, blocks: 6, pictures: 1 })
  assert.ok(existsSync(join(ref, 'seed', 'pictures', 'hero.jpg')))

  const resolved = resolveDb({ sqliteDb: '.pikku-runtime/dev.db' }, root, root)!
  await migrateAndCodegen(resolved)
  const stored: { bucket: string; key: string; visibility?: string }[] = []
  const content = {
    copyFile: async (a: {
      bucket: string
      key: string
      visibility?: string
    }) => {
      stored.push(a)
      return true
    },
  }
  const first = await seedFromFolder(resolved, join(ref, 'seed'), content)
  assert.deepEqual(first.created, { site_block: 6, site_page: 1 })
  assert.deepEqual(
    stored.map((s) => s.key),
    ['seed/site_block/about/4/image_key.jpg']
  )
  assert.equal(stored[0].bucket, 'site')
  assert.equal(stored[0].visibility, 'public')

  const runtime = await loadSqliteRuntime()
  const db = runtime.open(resolved.dbFile)
  try {
    const rows = db
      .prepare(
        'SELECT b.type, b.text, b.href, b.items, b.image_key, p.slug AS page FROM site_block b JOIN site_page p ON p.id = b.page_id ORDER BY b.position'
      )
      .all() as Record<string, unknown>[]
    assert.equal(rows[0].page, 'about')
    assert.equal(rows[1].text, 'We [bake](/bread).')
    assert.equal(rows[2].items, '["a","b"]')
    assert.equal(rows[3].href, '/contact')
    assert.equal(rows[4].image_key, 'seed/site_block/about/4/image_key.jpg')
    assert.equal(rows[5].href, 'https://x/missing.jpg')
  } finally {
    db.close()
  }
  const again = await seedFromFolder(resolved, join(ref, 'seed'), content)
  assert.deepEqual(again.skipped, { site_block: 6, site_page: 1 })
  assert.equal(
    readFileSync(join(ref, 'seed', 'pictures', 'hero.jpg'), 'utf8'),
    'jpg'
  )
})
