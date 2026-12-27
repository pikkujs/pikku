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
  appCustomCss,
  customClassesOf,
  inlineStyles,
} from '../../../src/functions/validate/checks/app-custom-css.check.js'
import { CheckProjects } from '../../../src/functions/validate/check-projects.js'

const runCheckIn = (dir: string) => new CheckProjects().run(appCustomCss, dir)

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
  test('the first run freezes what is there and reports nothing', async () => {
    const { repo } = app(
      { 'globals.css': entry, 'site.css': '.hero { color: red }' },
      '<p style={{ color: "red" }} />'
    )
    const first = await runCheckIn(repo)
    assert.deepStrictEqual(
      first.map((f) => f.path.endsWith('Page.tsx')),
      [true]
    )
    const baseline = JSON.parse(
      readFileSync(join(repo, 'styling-baseline.json'), 'utf8')
    )
    assert.deepStrictEqual(Object.keys(baseline.stylesheets), [
      'apps/app/src/styles/site.css',
    ])
  })

  test('a new stylesheet, a module and a new class are refused', async () => {
    const { repo, dir } = app({ 'globals.css': entry })
    await runCheckIn(repo)
    write(dir, 'public-site.css', '.home-hero h1 { color: red }')
    write(dir, 'a.module.css', '.x { color: red }')
    write(
      dir,
      'globals.css',
      `${entry}\n@utility course-offer { color: red }\n.card { padding: 1px }`
    )
    const findings = await runCheckIn(repo)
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

  test('what is frozen passes, and the baseline shrinks as it is converted', async () => {
    const { repo, dir } = app({
      'globals.css': entry,
      'site.css': "@import 'tailwindcss'; .a{} .b{}",
    })
    await runCheckIn(repo)
    assert.deepStrictEqual(await runCheckIn(repo), [])
    write(dir, 'site.css', "@import 'tailwindcss'; .a{}")
    assert.deepStrictEqual(await runCheckIn(repo), [])
    const baseline = JSON.parse(
      readFileSync(join(repo, 'styling-baseline.json'), 'utf8')
    )
    assert.deepStrictEqual(
      baseline.stylesheets['apps/app/src/styles/site.css'],
      ['.a']
    )
    rmSync(join(dir, 'src', 'styles', 'site.css'))
    assert.deepStrictEqual(await runCheckIn(repo), [])
    assert.deepStrictEqual(
      JSON.parse(readFileSync(join(repo, 'styling-baseline.json'), 'utf8'))
        .stylesheets,
      {}
    )
  })

  test('every style prop is refused, whatever its value', async () => {
    const { repo } = app(
      { 'globals.css': entry },
      '<p style={{ marginTop: 24 }} /><i style={{ width: `${p}%` }} />'
    )
    const findings = await runCheckIn(repo)
    assert.strictEqual(findings.length, 1)
    assert.match(findings[0].message, /2 style props/)
  })

  test('classes inside @theme and @layer base do not count, and nothing is written for a clean app', async () => {
    assert.deepStrictEqual(
      customClassesOf(
        '@layer base { .prose a { color: red } } @theme { --x: 1 }'
      ),
      []
    )
    assert.strictEqual(inlineStyles('<p style={{ "--x": 1 }} />'), 1)
    const { repo } = app({ 'globals.css': entry })
    assert.deepStrictEqual(await runCheckIn(repo), [])
    assert.ok(existsSync(join(repo, 'styling-baseline.json')))
  })
})
