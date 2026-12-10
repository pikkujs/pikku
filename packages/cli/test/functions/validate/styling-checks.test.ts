import assert from 'node:assert'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import {
  customClassesOf,
  runStylingChecks,
  staticInlineStyles,
} from '../../../src/functions/validate/styling-checks.js'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const entry = `@import 'tailwindcss';
@theme { --color-brand: #a3132f; }
@font-face { font-family: X; src: url(x.woff2); }
@layer base { h1 { font-size: 2rem; } }
`

const app = (files: Record<string, string>, tsx = '') => {
  const repo = mkdtempSync(join(tmpdir(), 'styling-'))
  roots.push(repo)
  const dir = join(repo, 'apps', 'app')
  mkdirSync(join(dir, 'src', 'styles'), { recursive: true })
  writeFileSync(join(dir, 'index.html'), '<html></html>')
  writeFileSync(join(dir, 'src', 'Page.tsx'), tsx)
  for (const [name, css] of Object.entries(files))
    writeFileSync(join(dir, 'src', 'styles', name), css)
  return { repo, dir }
}

const write = (dir: string, name: string, css: string) =>
  writeFileSync(join(dir, 'src', 'styles', name), css)

describe('validate and app styling', () => {
  test('the first run freezes what is there and reports nothing', () => {
    const { repo } = app(
      { 'globals.css': entry, 'site.css': '.hero { color: red }' },
      '<p style={{ color: "red" }} />'
    )
    assert.deepStrictEqual(runStylingChecks(repo), [])
    const baseline = JSON.parse(
      readFileSync(join(repo, 'styling-baseline.json'), 'utf8')
    )
    assert.deepStrictEqual(Object.keys(baseline.stylesheets), [
      'apps/app/src/styles/site.css',
    ])
    assert.deepStrictEqual(baseline.inlineStyles, {
      'apps/app/src/Page.tsx': 1,
    })
  })

  test('a new stylesheet, a module and a new class are refused', () => {
    const { repo, dir } = app({ 'globals.css': entry })
    runStylingChecks(repo)
    write(dir, 'public-site.css', '.home-hero h1 { color: red }')
    write(dir, 'a.module.css', '.x { color: red }')
    write(
      dir,
      'globals.css',
      `${entry}\n@utility course-offer { color: red }\n.card { padding: 1px }`
    )
    const findings = runStylingChecks(repo)
    assert.deepStrictEqual(
      findings.map((f) => f.id),
      ['app-custom-css', 'app-custom-css', 'app-custom-css']
    )
    assert.ok(
      findings.some(
        (f) =>
          /@utility course-offer/.test(f.message) && /\.card/.test(f.message)
      )
    )
  })

  test('what is frozen passes, and the baseline shrinks as it is converted', () => {
    const { repo, dir } = app({
      'globals.css': entry,
      'site.css': "@import 'tailwindcss'; .a{} .b{}",
    })
    runStylingChecks(repo)
    assert.deepStrictEqual(runStylingChecks(repo), [])
    write(dir, 'site.css', "@import 'tailwindcss'; .a{}")
    assert.deepStrictEqual(runStylingChecks(repo), [])
    const baseline = JSON.parse(
      readFileSync(join(repo, 'styling-baseline.json'), 'utf8')
    )
    assert.deepStrictEqual(
      baseline.stylesheets['apps/app/src/styles/site.css'],
      ['.a']
    )
    rmSync(join(dir, 'src', 'styles', 'site.css'))
    assert.deepStrictEqual(runStylingChecks(repo), [])
    assert.deepStrictEqual(
      JSON.parse(readFileSync(join(repo, 'styling-baseline.json'), 'utf8'))
        .stylesheets,
      {}
    )
  })

  test('a new literal style prop is refused, a computed one is not', () => {
    const { repo, dir } = app({ 'globals.css': entry })
    runStylingChecks(repo)
    writeFileSync(
      join(dir, 'src', 'Page.tsx'),
      '<p style={{ marginTop: 24 }} /><i style={{ width: `${p}%` }} /><b style={{ "--w": "3px", height: h }} />'
    )
    const findings = runStylingChecks(repo)
    assert.strictEqual(findings.length, 1)
    assert.match(findings[0].message, /1 new style prop/)
  })

  test('classes inside @theme and @layer base do not count, and nothing is written for a clean app', () => {
    assert.deepStrictEqual(
      customClassesOf(
        '@layer base { .prose a { color: red } } @theme { --x: 1 }'
      ),
      []
    )
    assert.strictEqual(
      staticInlineStyles('<p style={{ fontFamily: "a, b" }} />'),
      1
    )
    assert.strictEqual(staticInlineStyles('<p style={{ "--x": 1 }} />'), 0)
    const { repo } = app({ 'globals.css': entry })
    assert.deepStrictEqual(runStylingChecks(repo), [])
    assert.ok(existsSync(join(repo, 'styling-baseline.json')))
  })
})
