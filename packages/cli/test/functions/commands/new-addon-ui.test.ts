import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addonUiFiles } from '../../../src/functions/commands/new-addon-ui.js'
import { getPikkuCLIConfig } from '../../../src/utils/pikku-cli-config.js'

test('the scaffold declares screens, so the host can mount them', () => {
  const files = addonUiFiles('invoice-tracker')
  assert.match(files['src/screens.ts'], /definePlugin/)
  assert.doesNotMatch(files['src/screens.ts'], /defineScreens/)
  assert.match(files['src/screens.ts'], /title: 'invoice_tracker__title'/)
  assert.match(files['src/screens.ts'], /scope: 'project'/)
  assert.match(files['src/screens.ts'], /scopes: \['invoice-tracker:read'\]/)
})

test('every title is a key in the en catalog, which pikku all insists on', () => {
  const files = addonUiFiles('invoice-tracker')
  const en = JSON.parse(files['messages/en.json'])
  for (const [, key] of files['src/screens.ts'].matchAll(/title: '([^']+)'/g)) {
    assert.ok(en[key], `messages/en.json is missing ${key}`)
  }
  assert.ok(JSON.parse(files['package.json']).files.includes('messages'))
  assert.ok(JSON.parse(files['package.json']).files.includes('i18n'))
})

test("the package ships the addon's agents and skills, which Studio reads from it", () => {
  const files = addonUiFiles('invoice-tracker')
  const published = JSON.parse(files['package.json']).files
  assert.ok(published.includes('agents'))
  assert.ok(published.includes('skills'))
})

test('the screen scope is one the shipped function enforces', () => {
  const files = addonUiFiles('invoice-tracker')
  assert.match(
    files['src/functions/hello.function.ts'],
    /scopes: \['invoice-tracker:read'\]/
  )
})

test('the package publishes its screens through the addon exports', () => {
  const pkg = JSON.parse(addonUiFiles('x')['package.json'])
  assert.ok(pkg.exports['./.pikku/*'])
  assert.equal(pkg.name, '@pikku/addon-x')
})

test('the scope its screen and function require is declared, which the inspector insists on', () => {
  const files = addonUiFiles('invoice-tracker')
  assert.match(files['src/scopes.ts'], /defineScope/)
  assert.match(files['src/scopes.ts'], /'invoice-tracker': \{/)
  assert.match(files['src/scopes.ts'], /read: \{/)
  assert.match(files['src/index.ts'], /import '\.\/scopes\.js'/)
})

test('the scaffold declares the services types and factory pikku all requires', () => {
  const files = addonUiFiles('invoice-tracker')
  assert.match(
    files['types/application-types.d.ts'],
    /interface SingletonServices/
  )
  assert.match(files['src/services.ts'], /pikkuAddonServices/)
  assert.match(
    files['src/functions/hello.function.ts'],
    /#pikku\/addon\/function/
  )
})

test('package.json carries the studio block Studio links the addon by', () => {
  const pkg = JSON.parse(addonUiFiles('invoice-tracker')['package.json'])
  assert.deepEqual(pkg.studio, {
    addon: 'invoice-tracker',
    ui: './src',
    messages: './messages/{locale}.json',
  })
})

test('the emitted pikku.config.json loads and names no namespace', async () => {
  const files = addonUiFiles('invoice-tracker')
  const dir = await mkdtemp(join(tmpdir(), 'pikku-new-addon-ui-'))
  try {
    for (const name of ['package.json', 'tsconfig.json', 'pikku.config.json']) {
      await writeFile(join(dir, name), files[name]!)
    }
    const loaded = await getPikkuCLIConfig(
      { error() {}, warn() {}, info() {}, debug() {} } as never,
      join(dir, 'pikku.config.json'),
      []
    )
    assert.equal((loaded as { namespace?: string }).namespace, undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
