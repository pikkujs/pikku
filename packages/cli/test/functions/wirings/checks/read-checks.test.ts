import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  findProjectChecks,
  installedChecks,
  readChecks,
} from '../../../../src/functions/wirings/checks/read-checks.js'

const FILE = 'src/city.check.ts'

describe('checks read from source', () => {
  test('lists each export with its title and file', () => {
    const { found, problems } = readChecks(
      FILE,
      `export const cityMap = pikkuCheck({
        title: 'Everything Appi\\'s doing is on the map',
        func: async ({ meta }, _data, { report }) => {},
      })
      // export const old = pikkuCheck({ title: 'x' })
      export const other = pikkuCheck({ title: "Two", func() {} })`
    )
    assert.deepEqual(problems, [])
    assert.deepEqual(found, {
      cityMap: { title: "Everything Appi's doing is on the map", file: FILE },
      other: { title: 'Two', file: FILE },
    })
  })

  test('refuses a title that only running the file would give', () => {
    const { found, problems } = readChecks(
      FILE,
      'export const a = pikkuCheck({ title: `The ${name}`, func() {} })'
    )
    assert.deepEqual(found, {})
    assert.match(problems[0]!.message, /'a' needs a title/)
  })

  test('does not take a title from inside the function', () => {
    const { problems } = readChecks(
      FILE,
      `export const a = pikkuCheck({ func: () => { show({ title: 'No' }) } })`
    )
    assert.equal(problems.length, 1)
  })

  test('refuses a check in any other file', () => {
    const { problems } = readChecks(
      'src/city.ts',
      `export const a = pikkuCheck({ title: 'A', func() {} })`
    )
    assert.match(problems[0]!.message, /\*\.check\.ts/)
  })

  test('is not confused by globs and strings that look like code', () => {
    const { found, problems } = readChecks(
      FILE,
      `export const a = pikkuCheck({ title: 'A // b', func: ({ files }) => files.find('x/*/package.json') })
       export const b = pikkuCheck({ title: 'It\\u2019s "fine"', func: ({ files }) => files.find('y/*/z') })
       export const c: PikkuCheck = pikkuCheck({ func() {}, title: 'C' })`
    )
    assert.deepEqual(problems, [])
    assert.deepEqual(
      Object.values(found).map((check) => check.title),
      ['A // b', 'It’s "fine"', 'C']
    )
    assert.deepEqual(
      readChecks('src/help.ts', 'const s = "export const a = pikkuCheck({"'),
      { found: {}, problems: [] }
    )
  })

  for (const source of [
    `const a = pikkuCheck({ title: 'A', func() {} }); export { a }`,
    `export default pikkuCheck({ title: 'A', func() {} })`,
    `export const a = pikkuCheck(definition)`,
    `export const a = pikkuCheck({ title: 'A ' + b, func() {} })`,
  ]) {
    test(`says so when it cannot list ${source.slice(0, 40)}…`, () => {
      const { found, problems } = readChecks(FILE, source)
      assert.deepEqual(found, {})
      assert.equal(problems.length, 1)
    })
  }
})

test("a wired add-on's checks are listed from where it is installed", async () => {
  const root = await mkdtemp(join(tmpdir(), 'installed-checks-'))
  // In the package that wires it, which an isolated install leaves it in.
  const dir = 'packages/fn/node_modules/@x/pay'
  const addon = join(root, dir)
  await mkdir(join(addon, 'dist/.pikku/addon/check'), { recursive: true })
  await writeFile(join(root, 'packages/fn/package.json'), '{"name":"fn"}')
  await writeFile(join(addon, 'package.json'), '{"name":"@x/pay"}')
  await writeFile(
    join(addon, 'dist/.pikku/addon/check/pikku-checks-meta.gen.json'),
    JSON.stringify({ hook: { title: 'Heard', file: 'src/hook.check.ts' } })
  )
  const file = join(root, 'packages/fn/src/pay.wiring.ts')
  const missing: string[] = []
  assert.deepEqual(
    await installedChecks(
      { rootDir: root, configDir: root },
      [
        ['pay', { package: '@x/pay', file }],
        ['far', { package: '@x/pay', file, remote: true }],
        ['gone', { package: '@x/gone', file }],
      ],
      (name) => missing.push(name)
    ),
    {
      'pay:hook': {
        title: 'Heard',
        file: 'src/hook.check.ts',
        addon: { name: 'pay', package: '@x/pay', dir, built: 'dist/' },
      },
    }
  )
  assert.deepEqual(missing, ['gone'])
  await writeFile(
    join(addon, 'package.json'),
    JSON.stringify({
      name: '@x/pay',
      exports: { './.pikku/*': './.pikku/addon/*' },
    })
  )
  assert.deepEqual(
    await installedChecks({ rootDir: root, configDir: root }, [
      ['pay', { package: '@x/pay', file }],
    ]),
    {}
  )
  await rm(root, { recursive: true })
})

test('paths are relative to the config folder, not to rootDir', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'checks-root-dir-'))
  const rootDir = join(configDir, 'backend')
  const addon = join(rootDir, 'node_modules/@x/pay')
  await mkdir(join(addon, 'out/pay/.pikku/addon/check'), { recursive: true })
  await mkdir(join(rootDir, 'src'), { recursive: true })
  await writeFile(
    join(rootDir, 'src/a.check.ts'),
    `export const a = pikkuCheck({ title: 'A', func() {} })`
  )
  // Built somewhere other than dist, which its export says.
  await writeFile(
    join(addon, 'package.json'),
    JSON.stringify({
      name: '@x/pay',
      exports: { './.pikku/*': './out/pay/.pikku/addon/*' },
    })
  )
  await writeFile(
    join(addon, 'out/pay/.pikku/addon/check/pikku-checks-meta.gen.json'),
    JSON.stringify({ hook: { title: 'Heard', file: 'src/hook.check.ts' } })
  )
  const config = { rootDir, configDir, sourceDirs: ['.'] }
  assert.equal(
    (await findProjectChecks(config)).found.a!.file,
    'backend/src/a.check.ts'
  )
  const found = await installedChecks(config, [['pay', { package: '@x/pay' }]])
  assert.deepEqual(found['pay:hook']!.addon, {
    name: 'pay',
    package: '@x/pay',
    dir: 'backend/node_modules/@x/pay',
    built: 'out/pay/',
  })
  await rm(configDir, { recursive: true })
})

test('prototype names are valid checks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'check-names-'))
  await writeFile(
    join(root, 'a.check.ts'),
    `export const __proto__ = pikkuCheck({title:'A',func(){}})
  export const constructor = pikkuCheck({title:'B',func(){}})`
  )
  const { found, problems } = await findProjectChecks({
    rootDir: root,
    configDir: root,
    sourceDirs: ['.'],
  })
  assert.deepEqual(problems, [])
  assert.deepEqual(Object.keys(found).sort(), ['__proto__', 'constructor'])
  await rm(root, { recursive: true })
})
