import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Use the same CLI that generated the disposable project. A new public
// runtime export must be exercised before the full suite can pass.
export function verifyPublicApi(dir, browser) {
  const read = (path) => readFileSync(join(dir, path), 'utf8')
  const cli = JSON.parse(read('node_modules/@pikku/cli/surface.json'))
  const observed = new Set(read('used-symbols.txt').trim().split(/\s+/))
  const inventory = new Set()
  for (const id of ['app', 'addon']) {
    const entry = cli.entryPoints.find((e) => e.id === id)
    assert(entry?.leaves.length, 'No public surface for ' + id)
    for (const { specifier, symbols } of entry.leaves) {
      if (!browser && specifier === '@pikku/react') continue
      for (const { kind, name } of symbols) {
        if (['function', 'class', 'const'].includes(kind))
          inventory.add(
            specifier.replace('#pikku/addon/', '#pikku/') + ':' + name
          )
      }
    }
  }
  assert(inventory.size)
  const missing = [...inventory].filter((k) => !observed.has(k))
  assert.deepEqual(missing, [], 'Unused public symbols')
  console.log(
    'PASS Pikku',
    cli.version,
    inventory.size,
    'public runtime symbols',
    browser ? 'including React' : 'excluding React'
  )
}
