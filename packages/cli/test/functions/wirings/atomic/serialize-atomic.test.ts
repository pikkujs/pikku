import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect, createRecordingLogger } from '@pikku/inspector/native'
import { compileAtomic } from '../../../../src/functions/wirings/atomic/serialize-atomic.js'

test('atomic declarations compile only closed, bounded operations', async (t) => {
  const rootDir = await mkdtemp(join(tmpdir(), 'pikku-atomic-'))
  t.after(() => rm(rootDir, { recursive: true, force: true }))
  const file = join(rootDir, 'operations.ts')
  const cases = {
    missingLimit: "const ids = await store.expired('leases')",
    lateSnapshot:
      "await store.del('rows', id); const n = await store.fieldCount('rows')",
    missingRetention: "await store.appendFields('events',{item:id})",
    global: 'const now = Date.now()',
    captured: 'if (units > external) return false',
    mutation: 'let total = 0',
    endless: 'while (true) {}',
    unsafe: "await store.eval('return 0')",
    effect: "await fetch('https://example.invalid')",
    stale:
      "await store.set('rows', id, 'a'); const row = await store.read('rows', id)",
    late: "await store.increment('stock', id, units); if (units > 1) return false",
    openGuard: "if (units > 1) { await store.increment('stock', id, 1) }",
    guardRead:
      "if (units > 1) { await store.increment('stock', id, 1); const n = await store.get('stock', id); return false }",
    guardAfterItem:
      "for (const item of items) { if (item.units > 1) return false; await store.decrement('stock', item.id, item.units) }",
    nested: 'for (const a of items) { for(const b of items) {} }',
  }
  const declaration = (name: string, body: string) =>
    `export const ${name} = declareAtomic({
      name: 'Test', description: 'Test', input: Input, output: Output,
      func: async (store, {id, units, items}) => { ${body}\nreturn true }
    })`
  await writeFile(
    file,
    [
      "import { pikkuAtomicFunc as declareAtomic } from '@pikku/core/services'",
      declaration(
        'valid',
        "const stock = await store.get('stock', id); if(stock < units || (stock === 0 && units > 0)) return false; if(id) return false; await store.decrement('stock', id, units)"
      ),
      declaration(
        'batch',
        `
        for (const item of items) {
          if ((await store.get('stock', item.id)) < item.units) return false
        }
        for (const item of items) {
          await store.decrement('stock', item.id, item.units)
        }
      `
      ),
      declaration(
        'refuse',
        "const used = await store.get('window', id); if (used >= units) { await store.increment('refused', id, 1); await store.expire('refused', 1000); return false } await store.increment('window', id, 1)"
      ),
      ...Object.entries(cases).map(([name, body]) => declaration(name, body)),
    ].join('\n')
  )
  const state = await inspect(createRecordingLogger(), [file], { rootDir })
  const ops = state.atomicFunctions!
  assert.equal(ops.length, 3 + Object.keys(cases).length)
  const [first, batch, refuse, ...bad] = ops
  const loop = compileAtomic(batch!)
  assert.equal(loop.lua.match(/ipairs\(/g)?.length, 2)
  assert.equal(loop.lua.match(/ipairs\(list\(/g)?.length, 1)
  const valid = compileAtomic(first!)
  assert.deepEqual(valid.keys, ['stock'])
  assert.match(valid.lua, /store.decrement/)
  assert.deepEqual(valid.lua.match(/boolean\([^)]+\)/g), [
    'boolean(data["id"])',
  ])
  const { lua, keys } = compileAtomic(refuse!)
  assert.deepEqual(keys, ['window', 'refused'])
  assert.match(
    lua,
    /then store\.increment\(keys\[2\], data\["id"\], 1\)\nstore\.expire\(keys\[2\], 1000\)\nreturn false end\nstore\.increment\(keys\[1\], data\["id"\], 1\)\nreturn true$/
  )
  assert.equal(Object.hasOwn(state.functions.meta, 'valid'), false)
  assert.throws(
    () => compileAtomic(bad.find((entry) => entry.name === 'effect')!),
    /Move 'fetch' outside/
  )
  for (const entry of bad)
    assert.throws(
      () => compileAtomic(entry),
      new RegExp("pikkuAtomicFunc '" + entry.name + "'")
    )
})
