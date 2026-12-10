import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  captureDataGate,
  captureDataProblems,
} from '../../src/intake/capture-data.js'
import { removeThrowaways } from '../lib/test-support.js'
import { SITE, wildwomanProject } from '../lib/wildwoman.js'

afterEach(removeThrowaways)

const siteOf = async (opts?: { drop?: string[] }) =>
  join(await wildwomanProject('b83b2adb', opts), SITE)

const edit = (file: string, change: (json: any) => void) => {
  const json = JSON.parse(readFileSync(file, 'utf8'))
  change(json)
  writeFileSync(file, JSON.stringify(json))
}

const rules = (findings: Array<{ rule?: string }>) =>
  findings.map((finding) => finding.rule)

describe('captureDataProblems', () => {
  test('the real capture has no high finding, and the short page is not judged by its text ratio', async () => {
    const findings = captureDataProblems(await siteOf())
    assert.deepStrictEqual(
      findings.filter((finding) => finding.severity === 'high'),
      []
    )
    // circle-agreement keeps 0.15 of its captured text, but 351 of its 414 characters are the site's menu, header and
    // footer, which the blocks leave out: under 1000 characters the ratio says nothing.
    assert.deepStrictEqual(
      findings.filter((finding) => finding.rule === 'thin-blocks'),
      []
    )
  })

  test('a long page whose blocks lost most of its text is a thin-blocks finding', async () => {
    const site = await siteOf()
    edit(join(site, 'seed/site_block.json'), (blocks) => {
      for (const block of blocks)
        if (block.page_id.slug === 'about' && block.text)
          block.text = block.text.slice(0, 3)
    })
    const thin = captureDataProblems(site).filter(
      (finding) => finding.rule === 'thin-blocks'
    )
    assert.strictEqual(thin.length, 1)
    assert.match(thin[0]!.message, /Page "about"/)
    assert.strictEqual(thin[0]!.severity, 'medium')
  })

  test('the text ratio of every page against the capture', async () => {
    const site = await siteOf()
    const blocks = JSON.parse(
      readFileSync(join(site, 'seed/site_block.json'), 'utf8')
    )
    const pages = JSON.parse(
      readFileSync(join(site, 'seed/site_page.json'), 'utf8')
    )
    const documents = new Set(
      pages.filter((p: any) => p.kind === 'document').map((p: any) => p.slug)
    )
    const ratios: Record<string, number> = {}
    for (const page of pages) {
      if (documents.has(page.slug)) continue
      const said = JSON.parse(
        readFileSync(join(site, `${page.slug}.json`), 'utf8')
      ).text.length
      const kept = blocks
        .filter((b: any) => b.page_id.slug === page.slug)
        .reduce(
          (sum: number, b: any) =>
            sum +
            String(b.text ?? '').length +
            (b.items ? JSON.parse(b.items).join(' ').length : 0),
          0
        )
      ratios[page.slug] = kept / said
    }
    const under = Object.entries(ratios).filter(([, ratio]) => ratio < 0.2)
    assert.deepStrictEqual(
      under.map(([slug]) => slug),
      ['circle-agreement']
    )
    assert.ok(Math.abs(ratios['circle-agreement']! - 0.15) < 0.01)
    assert.ok(Math.min(...Object.values(ratios).filter((r) => r > 0.2)) > 0.4)
  })

  test('a dropped screenshot or content file is a missing page', async () => {
    const shot = captureDataProblems(await siteOf({ drop: ['about-390.jpg'] }))
    assert.ok(
      shot.some(
        (f) =>
          f.rule === 'missing-page' &&
          f.severity === 'high' &&
          f.message.includes('about-390.jpg')
      )
    )
    const content = captureDataProblems(
      await siteOf({ drop: ['content/pages/about.json'] })
    )
    assert.ok(
      content.some(
        (f) =>
          f.rule === 'missing-page' &&
          f.message.includes(join('content', 'pages', 'about.json'))
      )
    )
  })

  describe('seed pictures', () => {
    const first = (site: string) =>
      JSON.parse(readFileSync(join(site, 'seed/site_block.json'), 'utf8')).find(
        (block: any) => block.image_key
      ).image_key.file as string

    test('one renamed to ../x.jpg', async () => {
      const site = await siteOf()
      writeFileSync(join(site, 'x.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
      edit(join(site, 'seed/site_block.json'), (blocks) => {
        blocks.find((block: any) => block.image_key).image_key.file = '../x.jpg'
      })
      assert.ok(rules(captureDataProblems(site)).includes('picture'))
    })

    test('one written as "hello"', async () => {
      const site = await siteOf()
      writeFileSync(join(site, 'seed', first(site)), 'hello')
      assert.ok(rules(captureDataProblems(site)).includes('picture'))
    })

    test('one of 0 bytes', async () => {
      const site = await siteOf()
      writeFileSync(join(site, 'seed', first(site)), '')
      assert.ok(rules(captureDataProblems(site)).includes('picture'))
    })

    test('real formats are accepted: AVIF, ICO, BMP, and an SVG that starts with a doctype or a comment', async () => {
      const formats: Buffer[] = [
        Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypavif')]),
        Buffer.from([0, 0, 1, 0, 1, 0]),
        Buffer.from('BM....'),
        Buffer.from('<!-- logo --><svg xmlns="http://www.w3.org/2000/svg"/>'),
        Buffer.from('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"><svg/>'),
      ]
      for (const bytes of formats) {
        const site = await siteOf()
        writeFileSync(join(site, 'seed', first(site)), bytes)
        assert.ok(
          !rules(captureDataProblems(site)).includes('picture'),
          bytes.toString('latin1').slice(0, 20)
        )
      }
    })

    test('one missing', async () => {
      const site = await siteOf()
      rmSync(join(site, 'seed', first(site)))
      assert.ok(rules(captureDataProblems(site)).includes('picture'))
    })
  })

  test('a line of pages.txt that is not an address, and a null row in the seed, are findings and not crashes', async () => {
    const site = await siteOf()
    writeFileSync(
      join(site, 'pages.txt'),
      `${readFileSync(join(site, 'pages.txt'), 'utf8')}not a url\n`
    )
    edit(join(site, 'seed/site_block.json'), (blocks) => blocks.push(null))
    const found = rules(captureDataProblems(site))
    assert.ok(found.includes('pages-list'))
  })

  test('a page of a template that was not sampled is not expected', async () => {
    const site = await siteOf()
    const base = 'https://www.wildwomanreborn.com/events'
    writeFileSync(
      join(site, 'pages.txt'),
      `${readFileSync(join(site, 'pages.txt'), 'utf8')}${base}/a\n${base}/b\n`
    )
    writeFileSync(
      join(site, 'templates.json'),
      JSON.stringify([
        { pattern: '/events/*', count: 2, sampled: [`${base}/a`] },
      ])
    )
    const missing = captureDataProblems(site)
      .filter((f) => f.rule === 'missing-page')
      .map((f) => f.message)
      .join('\n')
    assert.match(missing, /events__a/)
    assert.doesNotMatch(missing, /events__b/)
  })

  test('a duplicated slug and a dangling page_id each give a finding', async () => {
    const dup = await siteOf()
    edit(join(dup, 'seed/site_page.json'), (pages) => pages.push(pages[0]))
    assert.ok(rules(captureDataProblems(dup)).includes('duplicate-slug'))

    const dangling = await siteOf()
    edit(join(dangling, 'seed/site_block.json'), (blocks) => {
      blocks[0].page_id.slug = 'nope'
    })
    const findings = captureDataProblems(dangling)
    assert.ok(findings.some((f) => f.rule === 'dangling-ref'))
  })

  test('a page without a site_page row or blocks is found', async () => {
    const site = await siteOf()
    edit(join(site, 'seed/site_page.json'), (pages) =>
      pages.splice(
        pages.findIndex((p: any) => p.slug === 'about'),
        1
      )
    )
    edit(join(site, 'seed/site_block.json'), (blocks) =>
      blocks.splice(
        0,
        blocks.length,
        ...blocks.filter((b: any) => b.page_id.slug !== 'events')
      )
    )
    const findings = captureDataProblems(site)
    assert.ok(
      findings.some((f) => f.rule === 'seed-page' && /"about"/.test(f.message))
    )
    assert.ok(
      findings.some(
        (f) => f.rule === 'seed-blocks' && /"events"/.test(f.message)
      )
    )
  })

  test('a terms document whose behaviour has a form is a finding', async () => {
    const site = await siteOf()
    assert.ok(!rules(captureDataProblems(site)).includes('document'))
    edit(join(site, 'terms.behaviour.json'), (behaviour) => {
      behaviour.forms = [{ fields: [{ type: 'email' }] }]
    })
    assert.ok(
      captureDataProblems(site).some(
        (f) => f.rule === 'document' && /terms/.test(f.message)
      )
    )
  })

  test('a document with empty markdown is a finding', async () => {
    const site = await siteOf()
    edit(join(site, 'seed/site_page.json'), (pages) => {
      pages.find((p: any) => p.slug === 'terms').markdown = '  '
    })
    assert.ok(rules(captureDataProblems(site)).includes('document'))
  })

  test('the sitemap is compared with the page list', async () => {
    const site = await siteOf()
    const absent = captureDataProblems(site).filter(
      (f) => f.rule === 'sitemap-count'
    )
    assert.deepStrictEqual(
      absent.map((f) => f.severity),
      ['low']
    )
    const pages = readFileSync(join(site, 'pages.txt'), 'utf8')
    writeFileSync(join(site, 'sitemap.txt'), pages)
    assert.ok(!rules(captureDataProblems(site)).includes('sitemap-count'))
    writeFileSync(join(site, 'sitemap.txt'), `${pages}https://x.test/more\n`)
    const more = captureDataProblems(site).find(
      (f) => f.rule === 'sitemap-count'
    )
    // a sitemap also lists dead addresses, which the capture rightly drops: it never fails the gate
    assert.strictEqual(more?.severity, 'medium')
  })

  test('a capture without capture.json is a finding', async () => {
    const site = await siteOf({ drop: ['capture.json'] })
    assert.ok(rules(captureDataProblems(site)).includes('no-capture-json'))
  })

  test('no message claims faithfulness', async () => {
    const site = await siteOf({ drop: ['about-390.jpg', 'capture.json'] })
    edit(join(site, 'seed/site_page.json'), (pages) => pages.push(pages[0]))
    const messages = captureDataProblems(site).map((f) => f.message)
    assert.ok(messages.length >= 3)
    for (const message of messages)
      assert.doesNotMatch(message, /faithful|verified content/i)
  })
})

describe('captureDataGate', () => {
  const run = async (top: string) =>
    captureDataGate.func({}, undefined, {
      gate: { worktree: top },
    } as Parameters<typeof captureDataGate.func>[2])

  test('runs over each website reference and reports paths from the project root', async () => {
    const top = await wildwomanProject('b83b2adb', { drop: ['about-390.jpg'] })
    const findings = await run(top)
    assert.ok(
      findings.some(
        (f) =>
          f.rule === 'missing-page' &&
          f.file ===
            join(
              'artifacts',
              'references',
              'www.wildwomanreborn.com',
              'about-390.jpg'
            )
      )
    )
  })

  test('skips a reference that is not a website, and a project without any', async () => {
    const top = await wildwomanProject('b83b2adb', { drop: ['about-390.jpg'] })
    edit(join(top, SITE, 'reference.json'), (manifest) => {
      manifest.kind = 'figma'
    })
    assert.deepStrictEqual(await run(top), [])
  })

  test('is a read-only gate that fails on high', () => {
    assert.strictEqual(captureDataGate.name, 'capture-data')
    assert.strictEqual(captureDataGate.failOn, 'high')
    assert.deepStrictEqual(captureDataGate.writes, [])
  })
})
