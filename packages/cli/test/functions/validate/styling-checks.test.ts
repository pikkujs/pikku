import assert from 'node:assert'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import {
  customClassesOf,
  runStylingChecks,
} from '../../../src/functions/validate/styling-checks.js'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const app = (files: Record<string, string>) => {
  const repo = mkdtempSync(join(tmpdir(), 'styling-'))
  roots.push(repo)
  const dir = join(repo, 'apps', 'app')
  mkdirSync(join(dir, 'src', 'styles'), { recursive: true })
  writeFileSync(join(dir, 'index.html'), '<html></html>')
  for (const [name, css] of Object.entries(files))
    writeFileSync(join(dir, 'src', 'styles', name), css)
  return repo
}

const entry = `@import 'tailwindcss';
@theme { --color-brand: #a3132f; }
@font-face { font-family: X; src: url(x.woff2); }
@layer base { h1 { font-size: 2rem; } }
`

describe('validate and app styling', () => {
  test('the Tailwind entry with tokens, fonts and element resets is clean', () => {
    assert.deepStrictEqual(runStylingChecks(app({ 'globals.css': entry })), [])
  })

  test('a stylesheet that does not import tailwindcss is refused', () => {
    const findings = runStylingChecks(
      app({
        'globals.css': entry,
        'public-site.css': '.home-hero h1 { color: red }',
      })
    )
    assert.deepStrictEqual(
      findings.map((f) => [
        f.id,
        f.severity,
        f.path.endsWith('public-site.css'),
      ]),
      [['app-custom-css', 'error', true]]
    )
  })

  test('a module stylesheet is refused', () => {
    const findings = runStylingChecks(
      app({ 'globals.css': entry, 'a.module.css': '.x { color: red }' })
    )
    assert.strictEqual(findings.length, 1)
  })

  test('@utility and class selectors in the entry are refused', () => {
    const findings = runStylingChecks(
      app({
        'globals.css': `${entry}\n@utility course-offer { color: red }\n.card { padding: 1px }`,
      })
    )
    assert.strictEqual(findings.length, 1)
    assert.match(findings[0].message, /@utility course-offer/)
    assert.match(findings[0].message, /\.card/)
  })

  test('classes inside @theme and @layer base do not count', () => {
    assert.deepStrictEqual(
      customClassesOf(
        '@layer base { .prose a { color: red } } @theme { --x: 1 }'
      ),
      []
    )
  })
})
