import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { wireAddonFile } from '../../../src/functions/commands/install-addon.js'
import { removeAddon } from '../../../src/functions/commands/addon-remove.js'

const wire = (
  name: string,
  packageName: string,
  uses?: Record<string, string>
) =>
  wireAddonFile({
    projectRoot: '',
    srcDir: '',
    name,
    camelName: name,
    pascalName: name,
    screamingName: name,
    packageName,
    addonDir: '',
    inWorkspace: false,
    mode: 'none',
    functions: {},
    uses,
  })

const app = () => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-addon-remove-'))
  const addonsDir = join(root, 'src')
  mkdirSync(addonsDir, { recursive: true })
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      dependencies: {
        '@pikku/addon-stripe': '^1',
        '@pikku/addon-resend': '^1',
      },
    })
  )
  writeFileSync(
    join(addonsDir, 'stripe.addon.ts'),
    wire('stripe', '@pikku/addon-stripe')
  )
  writeFileSync(
    join(addonsDir, 'resend.addon.ts'),
    wire('resend', '@pikku/addon-resend')
  )
  return { root, addonsDir }
}

const run = (
  { root, addonsDir }: { root: string; addonsDir: string },
  arg: string,
  overrides: { pmOk?: boolean; allOk?: boolean } = {}
) => {
  const calls: string[] = []
  const result = removeAddon({
    arg,
    addonsDir,
    packageDirs: [root],
    removeDependency: (pkg) => {
      calls.push(`remove ${pkg}`)
      return overrides.pmOk ?? true
    },
    regenerate: () => {
      calls.push('all')
      return overrides.allOk ?? true
    },
    log: (line) => calls.push(`log ${line}`),
  })
  return { result, calls }
}

describe('removeAddon', () => {
  test('deletes only the wiring file for that package, removes the dependency, regenerates', () => {
    const a = app()
    const { result, calls } = run(a, 'stripe')
    assert.equal(result.ok, true)
    assert.equal(existsSync(join(a.addonsDir, 'stripe.addon.ts')), false)
    assert.equal(existsSync(join(a.addonsDir, 'resend.addon.ts')), true)
    assert.deepEqual(
      calls.filter((c) => !c.startsWith('log')),
      ['remove @pikku/addon-stripe', 'all']
    )
  })

  test('says the data is kept', () => {
    const { calls } = run(app(), '@pikku/addon-stripe')
    assert.ok(calls.some((c) => c.startsWith('log Your data is kept')))
  })

  test('refuses an add-on that is not wired, and changes nothing', () => {
    const a = app()
    const { result, calls } = run(a, 'twilio')
    assert.equal(result.ok, false)
    assert.match((result as { reason: string }).reason, /not wired/)
    assert.deepEqual(calls, [])
    assert.equal(existsSync(join(a.addonsDir, 'stripe.addon.ts')), true)
  })

  test('refuses an add-on another add-on uses', () => {
    const a = app()
    writeFileSync(
      join(a.addonsDir, 'billing.addon.ts'),
      wire('billing', '@acme/addon-billing', {
        '@pikku/addon-stripe': 'stripe',
      })
    )
    const { result, calls } = run(a, 'stripe')
    assert.equal(result.ok, false)
    assert.match((result as { reason: string }).reason, /@acme\/addon-billing/)
    assert.deepEqual(calls, [])
    assert.equal(existsSync(join(a.addonsDir, 'stripe.addon.ts')), true)
  })

  test('puts the wiring file back when the package manager fails', () => {
    const a = app()
    const { result } = run(a, 'stripe', { pmOk: false })
    assert.equal(result.ok, false)
    assert.equal(existsSync(join(a.addonsDir, 'stripe.addon.ts')), true)
  })
})
