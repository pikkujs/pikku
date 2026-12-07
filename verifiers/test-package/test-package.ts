import { test } from 'node:test'
import * as assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { copyFile, readdir, readFile, rm } from 'node:fs/promises'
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
  assert.match(barrel, /readVirtualUserHttpResponse/)
  assert.match(barrel, /createCookieJar/)
  assert.doesNotMatch(barrel, /postScenarioJson|ScenarioHttpResponse/)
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
  assert.match(
    barrel,
    /export \{ postScenarioJson, type ScenarioJsonRequest \} from '@pikku\/test\/scenario'/
  )
  assert.match(
    barrel,
    /export type \{ VirtualUserHttpResponse \} from '@pikku\/core\/virtual-user'/
  )
  assert.doesNotMatch(barrel, /ScenarioHttpResponse|readScenarioHttpResponse/)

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

const farewellSchema = () =>
  JSON.parse(
    readFileSync(
      join(
        process.cwd(),
        'with-scenarios/.pikku/scenarios/schemas/schemas/SaysFarewellInput.schema.json'
      ),
      'utf8'
    )
  )

test('a first run reads the schemas of a step that declares them', () => {
  assert.deepEqual(farewellSchema().required, ['name'])
})

test('a project whose generated barrel is still the stub reads its steps on the next run', async () => {
  const project = join(process.cwd(), 'with-scenarios')
  const barrel = join(project, '.pikku/scenarios/pikku-scenario-types.gen.ts')
  await copyFile(
    join(process.cwd(), '.pikku/scenarios/pikku-scenario-types.gen.ts'),
    barrel
  )
  await rm(join(project, '.pikku/scenarios/schemas'), { recursive: true })
  const result = spawnSync(
    process.execPath,
    [join(process.cwd(), '../../packages/cli/dist/bin/pikku.js')],
    { encoding: 'utf8', cwd: project, timeout: 300_000 }
  )
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(
    await readFile(barrel, 'utf8'),
    /export function pikkuScenario\b/
  )
  assert.deepEqual(farewellSchema().required, ['name'])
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

test('a standalone bundle of a project with scenarios and features carries none of the scenario runtime or the test kit', () => {
  const project = join(process.cwd(), 'with-scenarios')
  const plan = spawnSync(
    process.execPath,
    [
      join(process.cwd(), '../../packages/cli/dist/bin/pikku.js'),
      'deploy',
      'plan',
      '--provider',
      'standalone',
    ],
    { encoding: 'utf8', cwd: project, timeout: 300_000 }
  )
  assert.equal(plan.status, 0, plan.stdout + plan.stderr)
  assert.doesNotMatch(plan.stdout + plan.stderr, /Deploy build failed/)

  const bundle = readFileSync(
    join(
      project,
      '.deploy/standalone/verifiers-test-package-with-scenarios/bundle.js'
    ),
    'utf8'
  )

  // The bundle is minified, so a class is written `X=class extends …` and its
  // identifier is renamed. The constructor's own name assignment and the string
  // literals survive, which is what these controls and checks read.
  assert.ok(bundle.length > 100_000, 'the bundle is a real build')
  assert.equal(
    bundle.match(/this\.name\s*=\s*["']QueueJobDiscardedError["']/g)?.length,
    1,
    'core is bundled once, so the checks below can see a class that is there'
  )
  assert.match(bundle, /Hello \$\{/, "the app's own function is bundled")

  for (const absent of [
    '@pikku/test',
    'node:test',
    'PikkuScenarioService',
    'ScenarioHookError',
    'ScenarioWitnessDisagreement',
    'A scenario lifecycle hook failed.',
    'observed different things on different surfaces',
    'defineServiceTests',
    'per-user isolation',
    'greetingScenario',
    'greetingFeature',
    'greetsPolitely',
    'seesTheGreeting',
  ]) {
    assert.ok(!bundle.includes(absent), `the bundle contains '${absent}'`)
  }
})
