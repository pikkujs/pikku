import { test } from 'node:test'
import * as assert from 'node:assert'
import { readdir, readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const NOT_EXPORTED =
  /ERR_PACKAGE_PATH_NOT_EXPORTED|not defined by "exports"|Cannot find/

const filesUnder = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true, recursive: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))

test('core no longer ships the testing entry points', () => {
  assert.throws(() => require.resolve('@pikku/core/testing'), NOT_EXPORTED)
  assert.throws(
    () => require.resolve('@pikku/core/telemetry-store/testing'),
    NOT_EXPORTED
  )
})

test('@pikku/test is MIT and takes core as a peer dependency', async () => {
  const manifest = JSON.parse(
    await readFile(require.resolve('@pikku/test/package.json'), 'utf8')
  )
  assert.equal(manifest.license, 'MIT')
  assert.ok(manifest.peerDependencies['@pikku/core'])
  assert.equal(manifest.dependencies, undefined)
  assert.deepEqual(Object.keys(manifest.exports).sort(), [
    '.',
    './package.json',
    './telemetry-store',
  ])
})

test('the suites from @pikku/test run green against core in-memory services', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--test',
      '--test-reporter=tap',
      join(process.cwd(), 'src/service-suite.ts'),
    ],
    { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } }
  )
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const passed = Number(/^# pass (\d+)/m.exec(result.stdout)?.[1])
  assert.ok(passed >= 20, `only ${passed} cases ran\n${result.stdout}`)
  assert.match(result.stdout, /^# fail 0/m)
})

test('the reference telemetry store passes its own conformance suite', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--test',
      '--test-reporter=tap',
      join(process.cwd(), 'src/telemetry-suite.ts'),
    ],
    { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } }
  )
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.ok(Number(/^# pass (\d+)/m.exec(result.stdout)?.[1]) >= 20)
})

test('nothing the CLI generates names the test package', async () => {
  const generated = await filesUnder(join(process.cwd(), '.pikku'))
  assert.ok(generated.length > 0)
  const offenders: string[] = []
  for (const file of generated)
    if ((await readFile(file, 'utf8')).includes('@pikku/test'))
      offenders.push(file)
  assert.deepEqual(offenders, [])
})
