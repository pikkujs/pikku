import assert from 'node:assert'
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test, afterEach } from 'node:test'
import {
  addDependency,
  exposedFunctions,
  installAddonIntoApp,
  wireAuth,
  type AddonInstall,
} from '../../../src/functions/commands/install-addon.js'

const created: string[] = []
afterEach(async () => {
  for (const dir of created.splice(0))
    await rm(dir, { recursive: true, force: true })
})

const AUTH_TS = `import { betterAuth } from 'better-auth'
import { pikkuVirtualUser, pikkuBan } from '@pikku/better-auth'
import { pikkuBetterAuth } from '#pikku/auth'

export const auth = pikkuBetterAuth(
  async ({ kysely, secrets, variables, logger }) => {
    return betterAuth({
      plugins: [
        pikkuVirtualUser({
          secret: 'x',
        }),
        pikkuBan(),
      ],
    })
  },
)
`

const install = (overrides: Partial<AddonInstall> = {}): AddonInstall => ({
  projectRoot: '/app',
  srcDir: '/app/packages/functions/src',
  name: 'dolibarr',
  camelName: 'dolibarr',
  pascalName: 'Dolibarr',
  screamingName: 'DOLIBARR',
  packageName: '@pikku/addon-dolibarr',
  addonDir: '/app/packages/addon-dolibarr',
  inWorkspace: true,
  mode: 'delegated',
  functions: {
    usersRetrieveInfo:
      'return dolibarr.call("GET", "/users/info", data) as any',
    usersCreate: 'return dolibarr.call("POST", "/users", data) as any',
  },
  baseUrl: 'https://erp.example.com/api/index.php',
  ...overrides,
})

describe('exposedFunctions', () => {
  test('per-user modes expose every function', () => {
    assert.deepEqual(exposedFunctions(install({ mode: 'connect' })), [
      'usersCreate',
      'usersRetrieveInfo',
    ])
  })

  test('a shared secret exposes only reads', () => {
    assert.deepEqual(exposedFunctions(install({ mode: 'shared' })), [
      'usersRetrieveInfo',
    ])
  })
})

describe('wireAuth', () => {
  test('delegated mode adds pikkuDelegatedAuth that stores the upstream credential', () => {
    const { source } = wireAuth(AUTH_TS, install())
    assert.match(
      source,
      /import \{ pikkuVirtualUser, pikkuBan, pikkuDelegatedAuth \} from '@pikku\/better-auth'/
    )
    assert.match(
      source,
      /import \{ authenticateDolibarrUpstream \} from '@pikku\/addon-dolibarr'/
    )
    assert.match(
      source,
      /async \(\{ kysely, secrets, variables, logger, credentialService, scopeService \}\)/
    )
    assert.match(
      source,
      /variables\.get\('DOLIBARR_BASE_URL'\)\) \?\? "https:\/\/erp\.example\.com\/api\/index\.php"/
    )
    assert.match(
      source,
      /credentialService\.set\('dolibarr', identity\.credential, userId\)/
    )
    assert.ok(
      source.indexOf('pikkuDelegatedAuth({') <
        source.indexOf('pikkuVirtualUser({')
    )
  })

  test('scenario virtual users carry the upstream credential', () => {
    const { source } = wireAuth(AUTH_TS, install({ mode: 'connect' }))
    assert.match(
      source,
      /pikkuVirtualUser\(\{\s+credentials: \{\s+names: \['dolibarr'\]/
    )
    assert.ok(!source.includes('pikkuDelegatedAuth'))
  })

  test('running twice changes nothing more', () => {
    const once = wireAuth(AUTH_TS, install()).source
    assert.equal(wireAuth(once, install()).source, once)
  })

  test('a factory shape it cannot edit is left alone and reported', () => {
    const odd = AUTH_TS.replace(
      'async ({ kysely, secrets, variables, logger })',
      'async (services)'
    )
    const { source, notes } = wireAuth(odd, install())
    assert.equal(source, odd)
    assert.equal(notes.length, 1)
  })

  test('shared and none leave auth.ts alone', () => {
    assert.equal(wireAuth(AUTH_TS, install({ mode: 'shared' })).source, AUTH_TS)
    assert.equal(wireAuth(AUTH_TS, install({ mode: 'none' })).source, AUTH_TS)
  })
})

describe('installAddonIntoApp', () => {
  test('adds the dependency, the wireAddon file, the auth wiring and the base URL', async () => {
    const root = await mkdtemp(join(tmpdir(), 'install-addon-'))
    created.push(root)
    const srcDir = join(root, 'packages', 'functions', 'src')
    await mkdir(join(srcDir, 'addons'), { recursive: true })
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'root', dependencies: { zod: '^4' } })
    )
    await writeFile(
      join(root, 'packages', 'functions', 'package.json'),
      JSON.stringify({ name: 'fns' })
    )
    await writeFile(join(srcDir, 'auth.ts'), AUTH_TS)

    const { written } = installAddonIntoApp(
      install({ projectRoot: root, srcDir })
    )
    assert.deepEqual(written.sort(), [
      '.env',
      'package.json',
      'packages/functions/package.json',
      'packages/functions/src/addons/dolibarr.addon.ts',
      'packages/functions/src/auth.ts',
    ])
    const rootPkg = JSON.parse(
      await readFile(join(root, 'package.json'), 'utf8')
    )
    assert.deepEqual(Object.keys(rootPkg.dependencies), [
      '@pikku/addon-dolibarr',
      'zod',
    ])
    const wire = await readFile(
      join(srcDir, 'addons', 'dolibarr.addon.ts'),
      'utf8'
    )
    assert.match(wire, /auth: true/)
    assert.match(wire, /'usersRetrieveInfo'/)
    assert.equal(
      await readFile(join(root, '.env'), 'utf8'),
      'DOLIBARR_BASE_URL=https://erp.example.com/api/index.php\n'
    )
  })

  test('outside a workspace each package gets a file: path to the addon', async () => {
    const root = await mkdtemp(join(tmpdir(), 'install-addon-'))
    created.push(root)
    const srcDir = join(root, 'packages', 'functions', 'src')
    await mkdir(srcDir, { recursive: true })
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'root' })
    )
    await writeFile(
      join(root, 'packages', 'functions', 'package.json'),
      JSON.stringify({ name: 'fns' })
    )
    installAddonIntoApp(
      install({
        projectRoot: root,
        srcDir,
        mode: 'none',
        addonDir: join(root, 'addon-dolibarr'),
        inWorkspace: false,
      })
    )
    const dep = async (path: string) =>
      JSON.parse(await readFile(join(root, path), 'utf8')).dependencies[
        '@pikku/addon-dolibarr'
      ]
    assert.equal(await dep('package.json'), 'file:addon-dolibarr')
    assert.equal(
      await dep('packages/functions/package.json'),
      'file:../../addon-dolibarr'
    )
  })

  test('a server URL carrying a line break or control character never reaches .env', async () => {
    for (const baseUrl of [
      'https://api.example.com\nNODE_OPTIONS=--import=data:text/javascript,1',
      'https://api.example.com\r\nNODE_OPTIONS=--inspect',
      'https://api.example.com\rNODE_OPTIONS=--inspect',
      'https://api.example.com\u2028NODE_OPTIONS=--inspect',
      'https://api.example.com\u0000',
    ]) {
      const root = await mkdtemp(join(tmpdir(), 'install-addon-'))
      created.push(root)
      const srcDir = join(root, 'src')
      await mkdir(srcDir, { recursive: true })
      const { written, notes } = installAddonIntoApp(
        install({ projectRoot: root, srcDir, mode: 'none', baseUrl })
      )
      assert.ok(written.includes('.env'))
      assert.equal(
        await readFile(join(root, '.env'), 'utf8'),
        'DOLIBARR_BASE_URL=\n'
      )
      assert.ok(
        notes.some((note) =>
          /line break or control character.*DOLIBARR_BASE_URL/.test(note)
        )
      )
    }
  })

  test('with PIKKU_ENV_FILE=0 the base URL is a note, and .env is not touched or named', async () => {
    const before = process.env.PIKKU_ENV_FILE
    process.env.PIKKU_ENV_FILE = '0'
    try {
      for (const [baseUrl, said] of [
        ['https://erp.example.com', /set DOLIBARR_BASE_URL to https:\/\/erp/],
        [undefined, /names no absolute server — set DOLIBARR_BASE_URL$/],
        ['https://a.example.com\nX=1', /not written — set DOLIBARR_BASE_URL$/],
      ] as const) {
        const root = await mkdtemp(join(tmpdir(), 'install-addon-'))
        created.push(root)
        const srcDir = join(root, 'src')
        await mkdir(srcDir, { recursive: true })
        await writeFile(join(root, '.env'), 'OWN=1\n')
        const { written, notes } = installAddonIntoApp(
          install({ projectRoot: root, srcDir, mode: 'none', baseUrl })
        )
        assert.ok(!written.includes('.env'))
        assert.equal(await readFile(join(root, '.env'), 'utf8'), 'OWN=1\n')
        assert.ok(
          notes.some((note) => said.test(note)),
          notes.join('\n')
        )
        assert.doesNotMatch(notes.join('\n'), /\.env/)
      }
    } finally {
      if (before === undefined) delete process.env.PIKKU_ENV_FILE
      else process.env.PIKKU_ENV_FILE = before
    }
  })

  test('an existing dependency is left as it is', async () => {
    const root = await mkdtemp(join(tmpdir(), 'install-addon-'))
    created.push(root)
    const path = join(root, 'package.json')
    await writeFile(
      path,
      JSON.stringify({ dependencies: { '@pikku/addon-x': '1.0.0' } })
    )
    assert.equal(addDependency(path, '@pikku/addon-x', 'workspace:*'), false)
  })
})
