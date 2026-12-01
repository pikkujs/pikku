import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'))

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sources(join(dir, entry.name))
      : entry.name.endsWith('.ts')
        ? [join(dir, entry.name)]
        : []
  )

describe('the sideEffects allowlist', () => {
  test('names exactly the modules that register errors when imported', () => {
    const registering = sources(join(root, 'src'))
      .filter((file) => /^addError\(/m.test(readFileSync(file, 'utf-8')))
      .map(
        (file) =>
          `./dist/${relative(join(root, 'src'), file).replace(/\.ts$/, '.js')}`
      )
      .sort()
    assert.deepEqual([...manifest.sideEffects].sort(), registering)
    assert.ok(registering.length > 0)
  })
})
