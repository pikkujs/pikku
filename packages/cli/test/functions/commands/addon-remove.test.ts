import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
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
    sourceDir: addonsDir,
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

  test('a file that wires more than one add-on is refused, and nothing changes', () => {
    const a = app()
    const both =
      wire('stripe', '@pikku/addon-stripe') +
      wire('resend', '@pikku/addon-resend')
    writeFileSync(join(a.addonsDir, 'stripe.addon.ts'), both)
    const { result, calls } = run(a, 'stripe')
    assert.equal(result.ok, false)
    assert.equal(
      readFileSync(join(a.addonsDir, 'stripe.addon.ts'), 'utf8'),
      both
    )
    assert.deepEqual(calls, [])
  })

  test('a failure in the second package folder puts the first folder back too', () => {
    const a = app()
    const other = mkdtempSync(join(tmpdir(), 'pikku-addon-remove-other-'))
    const manifest = JSON.stringify({
      dependencies: { '@pikku/addon-stripe': '^1' },
    })
    writeFileSync(join(other, 'package.json'), manifest)
    const bytes = Buffer.from([0xff, 0xfe, 0x00, 0x80])
    writeFileSync(join(a.root, 'bun.lockb'), bytes)
    const before = readFileSync(join(a.root, 'package.json'))
    let n = 0
    const result = removeAddon({
      arg: 'stripe',
      sourceDir: a.addonsDir,
      packageDirs: [a.root, other],
      removeDependency: (_pkg, dir) => {
        if (++n === 1) {
          writeFileSync(join(dir, 'package.json'), '{}')
          writeFileSync(join(dir, 'bun.lockb'), 'junk')
          return true
        }
        return false
      },
      regenerate: () => true,
      log: () => {},
    })
    assert.equal(result.ok, false)
    assert.deepEqual(readFileSync(join(a.root, 'package.json')), before)
    assert.deepEqual(readFileSync(join(a.root, 'bun.lockb')), bytes)
    assert.equal(existsSync(join(a.addonsDir, 'stripe.addon.ts')), true)
  })

  test('refuses when a dependent maps an alias to the wired name', () => {
    const a = app()
    writeFileSync(
      join(a.addonsDir, 'billing.addon.ts'),
      wire('billing', '@acme/addon-billing', { payments: 'stripe' })
    )
    const { result, calls } = run(a, 'stripe')
    assert.equal(result.ok, false)
    assert.match((result as { reason: string }).reason, /@acme\/addon-billing/)
    assert.deepEqual(calls, [])
  })

  test('a mention of the package outside uses is not a dependency', () => {
    const a = app()
    writeFileSync(
      join(a.addonsDir, 'billing.addon.ts'),
      `// replaces '@pikku/addon-stripe'\n` +
        wire('billing', '@acme/addon-billing', {
          '@pikku/addon-resend': 'resend',
        })
    )
    const { result } = run(a, 'stripe')
    assert.equal(result.ok, true)
  })

  test('reads double-quoted wiring', () => {
    const a = app()
    writeFileSync(
      join(a.addonsDir, 'billing.addon.ts'),
      wire('billing', '@acme/addon-billing', {
        '@pikku/addon-stripe': 'stripe',
      }).replace(/'/g, '"')
    )
    const { result } = run(a, 'stripe')
    assert.equal(result.ok, false)
    assert.match((result as { reason: string }).reason, /@acme\/addon-billing/)
  })

  test('an exact wired name wins over the short-name expansion', () => {
    const a = app()
    writeFileSync(
      join(a.addonsDir, 'stripe.addon.ts'),
      wire('payments', '@pikku/addon-stripe')
    )
    writeFileSync(
      join(a.addonsDir, 'acme.addon.ts'),
      wire('stripe', '@acme/addon-payments')
    )
    const { result } = run(a, 'stripe')
    assert.equal(result.ok, true)
    assert.equal(
      (result as { packageName: string }).packageName,
      '@acme/addon-payments'
    )
  })

  test('says so when no package folder lists the dependency', () => {
    const a = app()
    writeFileSync(join(a.root, 'package.json'), '{}')
    const { result, calls } = run(a, 'stripe')
    assert.equal(result.ok, true)
    assert.ok(calls.some((c) => /no package was removed/.test(c)))
    assert.ok(!calls.includes('remove @pikku/addon-stripe'))
  })

  const twice = () => {
    const a = app()
    mkdirSync(join(a.addonsDir, 'wirings'))
    writeFileSync(
      join(a.addonsDir, 'wirings', 'eu.wirings.ts'),
      wire('stripe-eu', '@pikku/addon-stripe')
    )
    return a
  }

  test('a package wired twice loses one wiring and stays installed', () => {
    const a = twice()
    const { result, calls } = run(a, 'stripe')
    assert.equal(result.ok, true)
    assert.equal(existsSync(join(a.addonsDir, 'stripe.addon.ts')), false)
    assert.ok(existsSync(join(a.addonsDir, 'wirings', 'eu.wirings.ts')))
    assert.ok(!calls.includes('remove @pikku/addon-stripe'))
    assert.ok(calls.includes('all'))
  })

  test('a package name that matches two wirings is refused', () => {
    const { result, calls } = run(twice(), '@pikku/addon-stripe')
    assert.equal(result.ok, false)
    assert.match((result as { reason: string }).reason, /more than once/)
    assert.deepEqual(calls, [])
  })

  test('a dependent of the other instance does not block this one', () => {
    const a = twice()
    writeFileSync(
      join(a.addonsDir, 'billing.addon.ts'),
      wire('billing', '@acme/addon-billing', {
        '@pikku/addon-stripe': 'stripe',
      })
    )
    assert.equal(run(a, 'stripe-eu').result.ok, true)
    assert.equal(run(a, 'stripe').result.ok, false)
  })

  test('refuses while another file imports the package', () => {
    const a = app()
    writeFileSync(
      join(a.addonsDir, 'auth.ts'),
      `import { authenticate } from '@pikku/addon-stripe'\n`
    )
    const { result, calls } = run(a, 'stripe')
    assert.equal(result.ok, false)
    assert.match((result as { reason: string }).reason, /auth\.ts/)
    assert.deepEqual(calls, [])
    assert.ok(existsSync(join(a.addonsDir, 'stripe.addon.ts')))
  })

  test('refuses a wiring file that holds other code', () => {
    for (const extra of [
      `defineSecret({ name: 'other', secretId: 'X' })\n`,
      `wireRemoteAddon({ name: 'cloud', package: '@acme/addon-cloud' })\n`,
    ]) {
      const a = app()
      const path = join(a.addonsDir, 'stripe.addon.ts')
      const text = extra + wire('stripe', '@pikku/addon-stripe')
      writeFileSync(path, text)
      const { result, calls } = run(a, 'stripe')
      assert.equal(result.ok, false)
      assert.match((result as { reason: string }).reason, /holds more than/)
      assert.equal(readFileSync(path, 'utf8'), text)
      assert.deepEqual(calls, [])
    }
  })

  test('comments and nested names do not confuse the wiring', () => {
    const a = app()
    writeFileSync(
      join(a.addonsDir, 'stripe.addon.ts'),
      `import { wireAddon } from '#pikku/addon'
// It's the "live" account; see https://stripe.com
/* wireAddon({ name: 'old', package: '@pikku/addon-old' }) */
wireAddon({
  secretOverrides: { name: 'nested' },
  name: 'stripe',
  package: '@pikku/addon-stripe',
});
`
    )
    assert.equal(run(a, 'nested').result.ok, false)
    assert.equal(run(a, 'stripe').result.ok, true)
  })

  test('a lockfile above the package folder is put back too', () => {
    const a = app()
    const installDir = mkdtempSync(join(tmpdir(), 'pikku-addon-remove-root-'))
    const lock = join(installDir, 'bun.lock')
    writeFileSync(lock, 'before')
    const result = removeAddon({
      arg: 'stripe',
      sourceDir: a.addonsDir,
      packageDirs: [a.root],
      installDir,
      removeDependency: () => {
        writeFileSync(lock, 'after')
        return false
      },
      regenerate: () => true,
      log: () => {},
    })
    assert.equal(result.ok, false)
    assert.equal(readFileSync(lock, 'utf8'), 'before')
    assert.ok(existsSync(join(a.addonsDir, 'stripe.addon.ts')))
  })
})
