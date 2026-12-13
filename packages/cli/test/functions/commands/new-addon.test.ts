import assert from 'node:assert'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test, afterEach } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { getPikkuCLIConfig } from '../../../src/utils/pikku-cli-config.js'
import {
  appPackagesDir,
  buildGeneratedAddon,
  workspaceCovers,
  getAddonFiles,
  getTestFiles,
  parseHeaderOptions,
  resolveAddonAuth,
  resolveAddonDepProtocol,
  type AddonVars,
} from '../../../src/functions/commands/new-addon.js'

const created: string[] = []

async function makeTmp() {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-new-addon-'))
  created.push(dir)
  return dir
}

async function writeJson(path: string, data: unknown) {
  await writeFile(path, JSON.stringify(data, null, 2), 'utf8')
}

afterEach(async () => {
  while (created.length) {
    await rm(created.pop()!, { recursive: true, force: true })
  }
})

describe('resolveAddonDepProtocol', () => {
  test('uses the workspace protocol inside a yarn workspace', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), {
      name: 'root',
      private: true,
      workspaces: ['packages/**'],
    })
    const target = join(root, 'packages', 'communication')
    await mkdir(target, { recursive: true })

    assert.equal(resolveAddonDepProtocol(target), 'workspace:*')
  })

  test('supports the object form of workspaces', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), {
      name: 'root',
      private: true,
      workspaces: { packages: ['packages/*'] },
    })
    const target = join(root, 'packages')
    await mkdir(target, { recursive: true })

    assert.equal(resolveAddonDepProtocol(target), 'workspace:*')
  })

  test('falls back to file: when there is no workspace ancestor', async () => {
    const root = await makeTmp()
    const target = join(root, 'standalone')
    await mkdir(target, { recursive: true })

    assert.equal(resolveAddonDepProtocol(target), 'file:..')
  })

  test('ignores an ancestor package.json that declares no workspaces', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), { name: 'not-a-workspace' })
    const target = join(root, 'nested')
    await mkdir(target, { recursive: true })

    assert.equal(resolveAddonDepProtocol(target), 'file:..')
  })

  test('tolerates unparseable package.json while walking up', async () => {
    const root = await makeTmp()
    await writeFile(join(root, 'package.json'), '{ not json', 'utf8')
    const target = join(root, 'nested')
    await mkdir(target, { recursive: true })

    assert.equal(resolveAddonDepProtocol(target), 'file:..')
  })
})

const vars = (displayName: string, description: string): AddonVars => ({
  name: 'crm',
  camelName: 'crm',
  pascalName: 'Crm',
  screamingName: 'CRM',
  displayName,
  description,
  category: 'General',
  addonDepProtocol: 'workspace:*',
})

/** Every flag combination that embeds the prose in a different shape. */
const flagVariants: Parameters<typeof getAddonFiles>[1][] = [
  { secret: false, variable: false, oauth: false },
  { secret: true, variable: true, oauth: false },
  { secret: false, variable: false, oauth: true },
  { secret: false, variable: false, oauth: false, credential: 'apikey' },
  { secret: false, variable: false, oauth: false, credential: 'bearer' },
  {
    secret: false,
    variable: false,
    oauth: false,
    credential: 'bearer',
    delegated: true,
  },
  { secret: false, variable: false, oauth: false, credential: 'oauth2' },
]

const parseErrors = (fileName: string, source: string) => {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true
  )
  return (file as unknown as { parseDiagnostics: ts.Diagnostic[] })
    .parseDiagnostics
}

const scaffoldErrors = (displayName: string, description: string) => {
  const errors: string[] = []
  for (const flags of flagVariants) {
    const files = getAddonFiles(vars(displayName, description), flags)
    for (const [path, source] of Object.entries(files)) {
      if (!path.endsWith('.ts')) {
        continue
      }
      for (const diagnostic of parseErrors(path, source)) {
        errors.push(`${path}: ${diagnostic.messageText}`)
      }
    }
  }
  return errors
}

describe('getAddonFiles', () => {
  test('the scaffold publishes its i18n/ catalogs', () => {
    const flags = { secret: false, variable: false, oauth: false }
    const pkg = JSON.parse(
      getAddonFiles(vars('Acme CRM', 'desc'), flags)['package.json']!
    )
    assert.ok(pkg.files.includes('i18n'))
  })

  /**
   * `outDir` is no longer a config key: generated files always go to `.pikku/`
   * beside pikku.config.json, and the CLI refuses a config that names it. A
   * scaffolded addon (and its test app) that wrote it failed its first `pikku`.
   */
  test('the generated pikku.config.json files do not name outDir', () => {
    const flags = { secret: false, variable: false, oauth: false }
    const addon = JSON.parse(
      getAddonFiles(vars('Acme CRM', 'desc'), flags)['pikku.config.json']!
    )
    const testApp = JSON.parse(
      getTestFiles(vars('Acme CRM', 'desc'))['pikku.config.json']!
    )
    assert.equal('outDir' in addon, false)
    assert.equal('outDir' in testApp, false)
  })

  /**
   * A scaffold that only parses is not one that loads: the config is read by the
   * strict loader, which refuses unknown keys.
   */
  test('the emitted pikku.config.json files load, with no namespace of their own', async () => {
    const quiet = { error() {}, warn() {}, info() {}, debug() {} } as never
    const flags = { secret: false, variable: false, oauth: false }
    for (const [kind, files] of [
      ['addon', getAddonFiles(vars('Acme CRM', 'desc'), flags)],
      ['test app', getTestFiles(vars('Acme CRM', 'desc'))],
    ] as const) {
      const dir = await makeTmp()
      await writeFile(join(dir, 'package.json'), files['package.json']!)
      await writeFile(join(dir, 'tsconfig.json'), files['tsconfig.json']!)
      await writeFile(
        join(dir, 'pikku.config.json'),
        files['pikku.config.json']!
      )
      const loaded = await getPikkuCLIConfig(
        quiet,
        join(dir, 'pikku.config.json'),
        []
      )
      assert.equal(loaded.rootDir, dir, kind)
      assert.equal((loaded as { namespace?: string }).namespace, undefined)
    }
  })

  test('scaffolds parseable sources for ordinary prose', () => {
    assert.deepEqual(scaffoldErrors('Acme CRM', 'Acme CRM integration'), [])
  })

  /**
   * `--display-name` and `--description` are free-form prose, and interpolated
   * raw into a quoted string an apostrophe terminated the literal — the
   * scaffolded addon did not compile before the user had written a line of it.
   * A backtick or a `${` does the same inside the generated template literals.
   */
  test('scaffolds parseable sources for prose needing escaping', () => {
    assert.deepEqual(
      scaffoldErrors(
        'Bob\'s "Big" CRM \\ Ltd ${escape} `tick`',
        'Bob\'s "Big" CRM \\ integration'
      ),
      []
    )
  })

  /**
   * The addon's package.json `imports` map points into `dist`, which is empty
   * until the addon has been built once — so its own source build resolves
   * `#pikku/<leaf>` through tsconfig `paths` instead. A `paths` map naming only
   * the hub leaves every leaf unresolvable, and the addon does not compile.
   */
  test('the tsconfig paths resolve the leaves, not the hub', () => {
    const addonPaths = JSON.parse(
      getAddonFiles(vars('Acme CRM', 'desc'), {
        secret: false,
        variable: false,
        oauth: false,
      })['tsconfig.json']!
    ).compilerOptions.paths

    assert.deepEqual(addonPaths, {
      '#pikku/*.js': ['./.pikku/*.ts'],
      '#pikku/*': ['./.pikku/*/index.ts', './.pikku/*'],
    })
  })

  /**
   * `pikku all` roots an addon's generated tree one level down, at
   * `.pikku/addon/`, so every published target has to carry that segment. The
   * subpath a consumer writes does not: it names `.pikku/rpc/...` exactly as it
   * would for an application, and the leaf stays the package's own business.
   */
  test('the published exports resolve into the addon leaf', () => {
    const exports = JSON.parse(
      getAddonFiles(vars('Acme CRM', 'desc'), {
        secret: false,
        variable: false,
        oauth: false,
      })['package.json']!
    ).exports

    assert.equal(exports['./.pikku/*'], './dist/.pikku/addon/*')
    assert.equal(
      exports['./.pikku/rpc/pikku-rpc-wirings-map.internal.gen.js'].types,
      './dist/.pikku/addon/rpc/pikku-rpc-wirings-map.internal.gen.d.ts'
    )
  })

  test('the test harness tsconfig resolves the leaves too', () => {
    const testPaths = JSON.parse(
      getTestFiles(vars('Acme CRM', 'desc'))['tsconfig.json']!
    ).compilerOptions.paths

    assert.deepEqual(testPaths, {
      '#pikku/*.js': ['./.pikku/*.ts'],
      '#pikku/*': ['./.pikku/*/index.ts', './.pikku/*'],
    })
  })

  /**
   * The application types live behind `@pikku/core/types`, not the package
   * root. A scaffold naming the root still parses, so every check above stays
   * green while `SingletonServices` extends an unresolved name — which the
   * inspector reads as an addon declaring no services at all.
   */
  const scaffolds = {
    addon: () =>
      getAddonFiles(vars('Acme CRM', 'desc'), {
        secret: false,
        variable: false,
        oauth: false,
      }),
    'addon test project': () => getTestFiles(vars('Acme CRM', 'desc')),
  }
  for (const [scaffold, files] of Object.entries(scaffolds)) {
    test(`the ${scaffold} application types name a subpath that exports them`, () => {
      const applicationTypes = files()['types/application-types.d.ts']!

      const specifier = applicationTypes.match(
        /import type \{[^}]*\} from '(@pikku\/core[^']*)'/
      )?.[1]
      assert.ok(specifier, 'the scaffold imports the core application types')

      const coreRoot = join(
        dirname(fileURLToPath(import.meta.url)),
        '../../../../core'
      )
      const subpath = specifier.slice('@pikku/core'.length) || '.'
      const target: string = JSON.parse(
        readFileSync(join(coreRoot, 'package.json'), 'utf8')
      ).exports[subpath === '.' ? '.' : `.${subpath}`]
      assert.ok(target, `@pikku/core does not export ${specifier}`)

      // The entry point re-exports rather than declares, so what it carries is
      // only visible by walking the chain — the names are declared in the same
      // file either way, and a check on the declaration passes for a subpath
      // that does not re-export them.
      const reachable = (entry: string, seen = new Set<string>()): string => {
        if (seen.has(entry)) return ''
        seen.add(entry)
        const source = readFileSync(entry, 'utf8')
        const resolve = (specifier: string) =>
          join(dirname(entry), specifier.replace(/\.js$/, '.ts'))
        let text = source
        for (const star of source.matchAll(
          /export (?:type )?\* from '(\.[^']*)'/g
        )) {
          text += reachable(resolve(star[1]!), seen)
        }
        for (const named of source.matchAll(
          /export (?:type )?\{([^}]*)\} from '(\.[^']*)'/g
        )) {
          const carried = reachable(resolve(named[2]!), new Set(seen))
          for (const name of named[1]!.split(',')) {
            const exported = name.trim().split(/\s+as\s+/)[0]
            if (!exported) continue
            const declaration = carried.match(
              new RegExp(
                `\\bexport (?:interface|type|const|class) ${exported}\\b`
              )
            )
            if (declaration) text += `\n${declaration[0]}`
          }
        }
        return text
      }

      const exported = reachable(
        join(
          coreRoot,
          target.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts')
        )
      )
      for (const name of applicationTypes.matchAll(/\bCore[A-Za-z]+/g)) {
        assert.match(
          exported,
          new RegExp(`\\bexport (?:interface|type) ${name[0]}\\b`),
          `${name[0]} is not reachable from ${specifier}`
        )
      }
    })
  }

  test('keeps composed prose in a single string literal', () => {
    const files = getAddonFiles(vars("Bob's CRM", 'desc'), {
      secret: true,
      variable: false,
      oauth: false,
    })

    assert.match(
      files['src/crm.secret.ts']!,
      /describe\("Bob's CRM API key"\)/,
      'the display name and the words around it are one literal'
    )
  })
})

describe('buildGeneratedAddon', () => {
  function recorder(statuses: Array<number | null> = []) {
    const calls: Array<{ command: string; args: string[]; cwd: string }> = []
    const run = (command: string, args: string[], cwd: string) => {
      calls.push({ command, args, cwd })
      return { status: statuses[calls.length - 1] ?? 0 }
    }
    return { calls, run }
  }

  function logs() {
    const info: string[] = []
    const error: string[] = []
    return {
      info,
      error,
      logger: {
        info: (m: string) => info.push(m),
        error: (m: string) => error.push(m),
      },
    }
  }

  test('installs at the workspace root, then builds in the addon', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), {
      name: 'root',
      private: true,
      workspaces: ['packages/*'],
    })
    await writeFile(join(root, 'yarn.lock'), '', 'utf8')
    const addonDir = join(root, 'packages', 'addon-crm')
    await mkdir(addonDir, { recursive: true })

    const { calls, run } = recorder()
    const { logger, error } = logs()
    assert.equal(buildGeneratedAddon(addonDir, logger, run), true)
    assert.deepEqual(error, [])
    assert.deepEqual(
      calls.map((c) => [c.command, c.args.join(' '), c.cwd]),
      [
        ['yarn', 'install', root],
        ['yarn', 'run build', addonDir],
      ]
    )
  })

  test('installs in the addon itself when the root declares no workspaces', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), { name: 'app' })
    await writeFile(join(root, 'package-lock.json'), '', 'utf8')
    const addonDir = join(root, 'addons', 'addon-crm')
    await mkdir(addonDir, { recursive: true })

    const { calls, run } = recorder()
    const { logger } = logs()
    assert.equal(buildGeneratedAddon(addonDir, logger, run), true)
    assert.deepEqual(
      calls.map((c) => [c.command, c.args.join(' '), c.cwd]),
      [
        ['npm', 'install', addonDir],
        ['npm', 'run build', addonDir],
      ]
    )
  })

  test("installs in the addon itself when the root's patterns exclude it", async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), {
      name: 'root',
      private: true,
      workspaces: ['packages/*'],
    })
    await writeFile(join(root, 'yarn.lock'), '', 'utf8')
    const addonDir = join(root, 'addons', 'addon-crm')
    await mkdir(addonDir, { recursive: true })

    const { calls, run } = recorder()
    const { logger } = logs()
    assert.equal(buildGeneratedAddon(addonDir, logger, run), true)
    assert.deepEqual(
      calls.map((c) => [c.command, c.args.join(' '), c.cwd]),
      [
        ['yarn', 'install', addonDir],
        ['yarn', 'run build', addonDir],
      ]
    )
  })

  test('stops at a failed install and never runs the build', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), {
      name: 'root',
      private: true,
      workspaces: ['packages/*'],
    })
    await writeFile(join(root, 'yarn.lock'), '', 'utf8')
    const addonDir = join(root, 'packages', 'addon-crm')
    await mkdir(addonDir, { recursive: true })

    const { calls, run } = recorder([1])
    const { logger, error } = logs()
    assert.equal(buildGeneratedAddon(addonDir, logger, run), false)
    assert.equal(calls.length, 1)
    assert.match(error.join('\n'), /yarn install failed/)
  })

  test('reports a failed build', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), {
      name: 'root',
      private: true,
      workspaces: ['packages/*'],
    })
    await writeFile(join(root, 'yarn.lock'), '', 'utf8')
    const addonDir = join(root, 'packages', 'addon-crm')
    await mkdir(addonDir, { recursive: true })

    const { calls, run } = recorder([0, 1])
    const { logger, error } = logs()
    assert.equal(buildGeneratedAddon(addonDir, logger, run), false)
    assert.equal(calls.length, 2)
    assert.match(error.join('\n'), /yarn run build failed/)
  })

  test('runs nothing when no package manager owns the tree', async () => {
    const addonDir = await makeTmp()
    const { calls, run } = recorder()
    const { logger, error } = logs()
    assert.equal(buildGeneratedAddon(addonDir, logger, run), false)
    assert.deepEqual(calls, [])
    assert.match(error.join('\n'), /Could not tell which package manager/)
  })
})

describe('workspaceCovers', () => {
  test('matches a single-segment pattern', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), { workspaces: ['packages/*'] })
    assert.equal(workspaceCovers(root, join(root, 'packages', 'crm')), true)
    assert.equal(workspaceCovers(root, join(root, 'addons', 'crm')), false)
    assert.equal(
      workspaceCovers(root, join(root, 'packages', 'group', 'crm')),
      false
    )
  })

  test('matches a deep pattern at any depth', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), { workspaces: ['packages/**'] })
    assert.equal(workspaceCovers(root, join(root, 'packages', 'crm')), true)
    assert.equal(
      workspaceCovers(root, join(root, 'packages', 'group', 'crm')),
      true
    )
    assert.equal(workspaceCovers(root, join(root, 'addons', 'crm')), false)
  })

  test('reads the object form, and covers nothing without workspaces', async () => {
    const object = await makeTmp()
    await writeJson(join(object, 'package.json'), {
      workspaces: { packages: ['packages/*'] },
    })
    assert.equal(workspaceCovers(object, join(object, 'packages', 'crm')), true)

    const plain = await makeTmp()
    await writeJson(join(plain, 'package.json'), { name: 'app' })
    assert.equal(workspaceCovers(plain, join(plain, 'packages', 'crm')), false)
  })

  test('covers neither the root itself nor a dir outside it', async () => {
    const root = await makeTmp()
    await writeJson(join(root, 'package.json'), { workspaces: ['packages/*'] })
    assert.equal(workspaceCovers(root, root), false)
    assert.equal(workspaceCovers(root, join(root, '..', 'elsewhere')), false)
  })
})

describe('openapi onboarding', () => {
  const vars: AddonVars = {
    name: 'acme',
    camelName: 'acme',
    pascalName: 'Acme',
    screamingName: 'ACME',
    displayName: 'Acme',
    description: 'Acme integration',
    category: 'General',
    addonDepProtocol: 'workspace:*',
  }
  const spec = (authType: any) =>
    ({ info: { title: 'Acme', version: '1' }, authType }) as any

  /**
   * Core builds per-request services only for a function that reads a wire
   * service. A per-user addon builds its client in `createWireServices` from the
   * caller's credential, so the client has to be typed as a wire service; typed
   * as a singleton, every function is marked `singletonServicesOnly`, core
   * skips `createWireServices`, and nothing ever errors.
   */
  describe('where the client is declared', () => {
    const perUser = {
      'a bearer credential': { credential: 'bearer', delegated: false },
      'an api key credential': { credential: 'apikey', delegated: false },
      'a delegated login': { credential: 'bearer', delegated: true },
      oauth2: { credential: undefined, delegated: false, oauth: true },
    } as const
    const declared = (files: Record<string, string>) => {
      const types = files['types/application-types.d.ts']!
      const singleton = types.match(
        /interface SingletonServices[^{]*\{([^}]*)\}/
      )![1]!
      const wire = types.match(/interface Services[^{]*\{([^}]*)\}/)![1]!
      return { singleton, wire }
    }

    for (const [label, mode] of Object.entries(perUser)) {
      test(`${label}: the client is a wire service and is not forced`, () => {
        const files = getAddonFiles(vars, {
          secret: false,
          variable: false,
          oauth: false,
          ...mode,
        })
        const { singleton, wire } = declared(files)
        assert.doesNotMatch(singleton, /acme/)
        assert.match(wire, /acme: AcmeService/)
        assert.match(files['src/services.ts']!, /createWireServices/)
        assert.equal(
          JSON.parse(files['pikku.config.json']!).forceRequiredServices,
          undefined
        )
      })
    }

    for (const [label, flags] of Object.entries({
      'a shared secret': { secret: true },
      'no auth': { secret: false },
    })) {
      test(`${label}: the client stays a singleton and is forced`, () => {
        const files = getAddonFiles(vars, {
          variable: false,
          oauth: false,
          ...flags,
        })
        const { singleton, wire } = declared(files)
        assert.match(singleton, /acme: AcmeService/)
        assert.doesNotMatch(wire, /acme/)
        assert.match(files['src/services.ts']!, /createSingletonServices/)
        assert.deepEqual(
          JSON.parse(files['pikku.config.json']!).forceRequiredServices,
          ['acme']
        )
      })
    }
  })

  test('the config lists the addon for the console and keeps its service', () => {
    const files = getAddonFiles(vars, {
      secret: false,
      variable: false,
      oauth: false,
    })
    const config = JSON.parse(files['pikku.config.json']!)
    assert.equal(config.node, undefined)
    assert.deepEqual(config.addon, {
      displayName: 'Acme',
      description: 'Acme integration',
      categories: ['General'],
      icon: './acme.svg',
    })
    assert.deepEqual(config.forceRequiredServices, ['acme'])
    assert.match(files['acme.svg']!, /^<svg /)
  })

  test('auth follows the spec, per user by default', () => {
    assert.equal(resolveAddonAuth(spec('apiKey'), {}).credential, 'apikey')
    assert.equal(resolveAddonAuth(spec('basic'), {}).credential, 'basic')
    assert.deepEqual(resolveAddonAuth(spec('oauth2'), {}), {
      mode: 'oauth2',
      credential: 'oauth2',
      secret: false,
      oauth: true,
    })
    assert.equal(
      resolveAddonAuth(spec('apiKey'), { auth: 'shared' }).mode,
      'shared'
    )
    assert.equal(
      resolveAddonAuth(spec('bearer'), { credential: 'apikey' }).credential,
      'apikey'
    )
  })

  test('a delegated auth-config wins over the spec', () => {
    const resolved = resolveAddonAuth(spec('apiKey'), {
      authConfig: { delegated: { loginPath: '/login' } } as any,
    })
    assert.equal(resolved.mode, 'delegated')
    assert.equal(resolved.credential, 'bearer')
  })

  test('a spec without security needs an explicit choice', () => {
    assert.throws(() => resolveAddonAuth(spec('none'), {}), /--auth none/)
    assert.equal(resolveAddonAuth(spec('none'), { auth: 'none' }).mode, 'none')
    assert.equal(
      resolveAddonAuth(spec('none'), {
        authConfig: { headerName: 'X-Key' } as any,
      }).credential,
      'apikey'
    )
  })

  test('header options survive the comma split of string[] options', () => {
    assert.deepEqual(
      parseHeaderOptions(['Authorization: Bearer x', 'Accept: a', 'b']),
      { Authorization: 'Bearer x', Accept: 'a, b' }
    )
    assert.throws(() => parseHeaderOptions(['no-colon']), /Name: value/)
  })

  test('a header option that arrives as one string, with no schema to split it', () => {
    assert.deepEqual(parseHeaderOptions('X-Spec-Token: let-me-in'), {
      'X-Spec-Token': 'let-me-in',
    })
    assert.deepEqual(
      parseHeaderOptions('Authorization: Bearer x,Accept: a,b'),
      {
        Authorization: 'Bearer x',
        Accept: 'a, b',
      }
    )
  })
})

describe('appPackagesDir', () => {
  test('beside the app when it lives in packages/<app>', () => {
    assert.equal(
      appPackagesDir('/w/proj/packages/functions'),
      '/w/proj/packages'
    )
  })
  test('inside the app otherwise', () => {
    assert.equal(appPackagesDir('/w/proj'), '/w/proj/packages')
  })
})

describe('generated addon config', () => {
  test('pikku.config.json has no outDir key', () => {
    const src = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '../../../src/functions/commands/new-addon.ts'
      ),
      'utf8'
    )
    assert.doesNotMatch(src, /outDir: '\.\/\.pikku'/)
  })
})
