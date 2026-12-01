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

test('core no longer ships the testing or scenario entry points', () => {
  for (const subpath of [
    '@pikku/core/testing',
    '@pikku/core/telemetry-store/testing',
    '@pikku/core/scenario',
    '@pikku/core/scenario/coverage',
    '@pikku/core/services/file-scenario-run-store',
  ]) {
    assert.throws(() => require.resolve(subpath), NOT_EXPORTED, subpath)
  }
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
    './scenario',
    './scenario/coverage',
    './scenario/run-store',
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

const generatedNaming = async (dir: string, needle: string) => {
  const found: string[] = []
  for (const file of await filesUnder(join(process.cwd(), dir)))
    if ((await readFile(file, 'utf8')).includes(needle))
      found.push(file.slice(process.cwd().length + 1))
  return found.sort()
}

test('a project with no scenario, feature or step gets a barrel that does not name the test package', async () => {
  assert.ok((await filesUnder(join(process.cwd(), '.pikku'))).length > 0)
  assert.deepEqual(await generatedNaming('.pikku', '@pikku/test'), [])

  const barrel = await readFile(
    join(process.cwd(), '.pikku/scenarios/pikku-scenario-types.gen.ts'),
    'utf8'
  )
  assert.match(barrel, /export type TypedScenario<Out = unknown> = never & Out/)
  assert.doesNotMatch(barrel, /pikkuScenario\b/)
})

test('a project that declares a step, a scenario and a feature gets a barrel that imports @pikku/test/scenario', async () => {
  const project = 'with-scenarios'
  const barrel = await readFile(
    join(
      process.cwd(),
      project,
      '.pikku/scenarios/pikku-scenario-types.gen.ts'
    ),
    'utf8'
  )
  assert.match(barrel, /from '@pikku\/test\/scenario'/)
  assert.doesNotMatch(barrel, /@pikku\/core\/scenario/)
  assert.match(barrel, /export function pikkuScenario\b/)
  assert.match(barrel, /export function pikkuFeature\b/)

  const registration = await readFile(
    join(
      process.cwd(),
      project,
      '.pikku/scenarios/pikku-scenario-wirings.gen.ts'
    ),
    'utf8'
  )
  assert.match(
    registration,
    /import \{ addFeature \} from '@pikku\/test\/scenario'/
  )
})

test('the test package reaches only the scenario side of a generated project, never the app bootstrap', async () => {
  const naming = await generatedNaming('with-scenarios/.pikku', '@pikku/test')
  assert.ok(naming.length > 0)
  const outsideScenarios = naming.filter(
    (file) =>
      !/^with-scenarios\/\.pikku\/(backends\/[^/]+\/)?scenarios\//.test(file)
  )
  assert.deepEqual(outsideScenarios, [])
})

test('createScenarioRunner from @pikku/test/scenario runs a generated scenario to green', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--test',
      '--test-reporter=tap',
      join(process.cwd(), 'with-scenarios/src/run-scenario.ts'),
    ],
    {
      encoding: 'utf8',
      cwd: join(process.cwd(), 'with-scenarios'),
      env: { ...process.env, NODE_ENV: 'test' },
    }
  )
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /^# pass 1/m)
  assert.match(result.stdout, /^# fail 0/m)
})
