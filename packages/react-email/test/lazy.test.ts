import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const src = join(dirname(fileURLToPath(import.meta.url)), '../src')

/**
 * Runs `script` in a fresh process, where `loaded()` lists which of the build
 * dependencies have been loaded so far: observed, not guessed.
 */
const run = (script: string) => {
  const result = spawnSync(
    process.execPath,
    [
      '-e',
      `const pattern = /\\/node_modules\\/(oxc-parser|magic-string|vite)\\//
const loaded = () => [...new Set(Object.keys(require.cache)
  .map((file) => pattern.exec(file)?.[1])
  .filter(Boolean))].sort()
${script}`,
    ],
    { encoding: 'utf8' }
  )
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout.trim().split('\n').pop()!)
}

describe('the build dependencies are not in a production install', () => {
  test('the root entry loads none of oxc-parser, magic-string or vite', () => {
    const result =
      run(`const main = await import(${JSON.stringify(join(src, 'index.ts'))})
console.log(JSON.stringify({ loaded: loaded(), exports: Object.keys(main) }))`)
    assert.deepEqual(result.loaded, [])
    assert.ok(result.exports.includes('toText'))
    assert.ok(result.exports.includes('Button'))
    assert.ok(!result.exports.includes('Tailwind'))
    assert.ok(result.exports.includes('Html'))
  })

  test('/dev loads vite when a source is created, not when it is imported', () => {
    const result =
      run(`const { createEmailSource } = await import(${JSON.stringify(join(src, 'dev.ts'))})
const before = loaded()
const source = createEmailSource({ root: process.cwd(), entry: 'nothing.ts' })
await source.load().catch(() => {})
await source.close()
console.log(JSON.stringify({ before, after: loaded() }))`)
    assert.deepEqual(result.before, [])
    assert.ok(result.after.includes('vite'))
  })

  test('/vite loads the parser and magic-string when an email is built, not when it is imported', () => {
    const result =
      run(`const { emailStyles } = await import(${JSON.stringify(join(src, 'vite.ts'))})
const before = loaded()
const root = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'lazy-'))
require('node:fs').writeFileSync(root + '/theme.css', ':root {}')
const plugin = emailStyles({ theme: 'theme.css' })
plugin.configResolved({ root })
await plugin.transform.call(
  { addWatchFile() {}, error(message) { throw new Error(message) } },
  'const a = <p className="p-4" />',
  root + '/a.tsx'
).catch(() => {})
console.log(JSON.stringify({ before, after: loaded() }))`)
    assert.deepEqual(result.before, [])
    assert.deepEqual(result.after, ['magic-string', 'oxc-parser'])
  })
})

describe('toText', () => {
  test('is the plain-text alternative of an email', async () => {
    const { toText } = await import('../src/index.js')
    assert.equal(
      toText(
        '<h1>Hello</h1><p>See <a href="https://x.test">this</a></p><img src="a.png"><p data-skip-in-text="true">hidden</p>'
      ),
      'Hello\n\nSee this https://x.test'
    )
    const columns = toText(
      '<table data-text="columns"><tr><td>Total</td><td>10</td></tr></table>'
    )
    assert.match(columns, /Total\s+10/)
  })
})
