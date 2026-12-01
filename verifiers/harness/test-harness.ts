import { test } from 'node:test'
import * as assert from 'node:assert'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { createRequire } from 'node:module'

const out = join(process.cwd(), '.pikku')
const read = (path: string) => readFile(join(out, path), 'utf8')

const filesUnder = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true, recursive: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))

test('harness declarations imported from @pikku/harness are read', async () => {
  const meta = JSON.parse(await read('harness/pikku-harness-meta.gen.json'))
  assert.deepEqual(meta.harnessesMeta.verifierHarness.gates, [
    { name: 'verifierTypesGate' },
    { name: 'verifierReviewer', failOn: 'medium' },
  ])
  assert.equal(
    meta.gateAgentsMeta.verifierReviewer.goal,
    'The change adds no unused code'
  )
  assert.equal(meta.gatesMeta.verifierTypesGate.harness, true)
  assert.deepEqual(meta.gatesMeta.verifierTypesGate.writes, [])
})

test('the gate names union holds every gate and gate agent', async () => {
  const names = await read('harness/pikku-harness-gate-names.gen.ts')
  assert.match(names, /"verifierReviewer" \| "verifierTypesGate"/)
})

test('nothing outside the harness output loads or lists a gate', async () => {
  // `pikku all` writes the harness output once at the top and once per backend.
  const all = await filesUnder(out)
  // surface-usage is a report of which Pikku exports each source file uses.
  const app = all.filter(
    (file) =>
      !relative(out, file).split(sep).includes('harness') &&
      !file.endsWith('surface-usage.gen.json')
  )
  const bootstraps = app.filter((file) => file.includes('bootstrap'))
  assert.ok(bootstraps.length > 0)
  for (const file of bootstraps)
    assert.doesNotMatch(await readFile(file, 'utf8'), /harness/i, file)
  // The app's own function is there, so an empty or missing output cannot pass.
  const mentions = async (word: string) => {
    const found: string[] = []
    for (const file of app)
      if ((await readFile(file, 'utf8')).includes(word))
        found.push(relative(out, file))
    return found
  }
  assert.notDeepEqual(await mentions('greet'), [])
  assert.deepEqual(await mentions('verifierTypesGate'), [])
  assert.deepEqual(await mentions('build.harness'), [])
})

test('core no longer ships a harness entry point', () => {
  const require = createRequire(import.meta.url)
  assert.throws(
    () => require.resolve('@pikku/core/harness'),
    /ERR_PACKAGE_PATH_NOT_EXPORTED|not defined by "exports"|Cannot find/
  )
})
