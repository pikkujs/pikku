import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { LocalMetaService } from '../../src/services/meta-service.js'
import type { MetaService } from '../../src/services/meta-service.js'

// knowledge: decisions/internals/scenario-meta-lives-apart-from-app-meta-but-merges-when-read-off-disk.md
describe('LocalMetaService reads the scenario meta alongside the app meta', () => {
  let pikkuDir: string

  before(async () => {
    pikkuDir = await mkdtemp(join(tmpdir(), 'pikku-meta-'))
    await mkdir(join(pikkuDir, 'workflow', 'meta'), { recursive: true })
    await mkdir(join(pikkuDir, 'scenarios', 'meta'), { recursive: true })
    await mkdir(join(pikkuDir, 'function'), { recursive: true })
    await mkdir(join(pikkuDir, 'scenarios'), { recursive: true })

    await writeFile(
      join(pikkuDir, 'workflow', 'meta', 'orderWorkflow.gen.json'),
      JSON.stringify({ name: 'orderWorkflow', source: 'dsl' })
    )
    await writeFile(
      join(pikkuDir, 'scenarios', 'meta', 'codeEditorScenario.gen.json'),
      JSON.stringify({
        name: 'codeEditorScenario',
        source: 'scenario',
        scenario: true,
      })
    )
    await writeFile(
      join(pikkuDir, 'function', 'pikku-functions-meta.gen.json'),
      JSON.stringify({ createTodo: { pikkuFuncId: 'createTodo' } })
    )
    await writeFile(
      join(pikkuDir, 'scenarios', 'pikku-scenario-functions-meta.gen.json'),
      JSON.stringify({
        opensPage: { pikkuFuncId: 'opensPage', scenarioStep: true },
      })
    )
  })

  after(async () => {
    await rm(pikkuDir, { recursive: true, force: true })
  })

  test('a scenario is still a workflow to whoever reads the meta', async () => {
    const meta = await new LocalMetaService(pikkuDir).getWorkflowMeta()
    assert.deepEqual(Object.keys(meta).sort(), [
      'codeEditorScenario',
      'orderWorkflow',
    ])
    assert.equal(meta['codeEditorScenario']!.source, 'scenario')
    assert.equal(meta['codeEditorScenario']!.scenario, true)
    assert.equal(meta['orderWorkflow']!.scenario, undefined)
  })

  test('a scenario step is still a function to whoever reads the meta', async () => {
    const meta = await new LocalMetaService(pikkuDir).getFunctionsMeta()
    assert.deepEqual(Object.keys(meta).sort(), ['createTodo', 'opensPage'])
    assert.equal(meta['opensPage']!.scenarioStep, true)
  })

  test('a project with no scenarios reads exactly what it has', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'pikku-meta-empty-'))
    await mkdir(join(empty, 'workflow', 'meta'), { recursive: true })
    await writeFile(
      join(empty, 'workflow', 'meta', 'orderWorkflow.gen.json'),
      JSON.stringify({ name: 'orderWorkflow', source: 'dsl' })
    )

    const service = new LocalMetaService(empty)
    assert.deepEqual(Object.keys(await service.getWorkflowMeta()), [
      'orderWorkflow',
    ])
    assert.deepEqual(Object.keys(await service.getFunctionsMeta()), [])

    await rm(empty, { recursive: true, force: true })
  })
})

describe('LocalMetaService reads where each scope tree came from', () => {
  test('a root keeps its display name and its origin', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-meta-scopes-'))
    await mkdir(join(dir, 'scopes'), { recursive: true })
    await writeFile(
      join(dir, 'scopes', 'pikku-scopes-meta.gen.json'),
      JSON.stringify({
        reports: { name: 'reports', origin: { kind: 'app' } },
        admin: {
          name: 'admin',
          displayName: 'Administration',
          origin: {
            kind: 'addon',
            package: '@pikku/addon-admin',
            displayName: 'Pikku Admin',
          },
        },
      })
    )

    const meta = await new LocalMetaService(dir).getScopesMeta()
    assert.deepEqual(meta['admin']!.origin, {
      kind: 'addon',
      package: '@pikku/addon-admin',
      displayName: 'Pikku Admin',
    })
    assert.equal(meta['admin']!.displayName, 'Administration')
    assert.deepEqual(meta['reports']!.origin, { kind: 'app' })

    await rm(dir, { recursive: true, force: true })
  })

  test('a project declaring no scopes reads an empty set', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-meta-noscopes-'))
    assert.deepEqual(await new LocalMetaService(dir).getScopesMeta(), {})
    await rm(dir, { recursive: true, force: true })
  })
})

// A run started without the generated module (the admin addon's) reads the
// production rule from here, so a missing file must mean "none declared".
describe('LocalMetaService reads the virtual-user environments', () => {
  test('the environments the build wrote come back as written', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-meta-env-'))
    try {
      await mkdir(join(dir, 'workflow'), { recursive: true })
      await writeFile(
        join(dir, 'workflow', 'virtual-user-environments.gen.json'),
        JSON.stringify({ staging: {}, production: { production: true } })
      )
      assert.deepEqual(
        await new LocalMetaService(dir).getVirtualUserEnvironmentsMeta(),
        { staging: {}, production: { production: true } }
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a build that wrote none reads as no environments', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-meta-env-'))
    try {
      assert.deepEqual(
        await new LocalMetaService(dir).getVirtualUserEnvironmentsMeta(),
        {}
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

// knowledge: decisions/internals/meta-text-is-translated-by-per-locale-override-files.md
describe('LocalMetaService overlays translated meta only when asked for a locale', () => {
  let root: string
  let pikkuDir: string
  const functions = {
    getUser: {
      pikkuFuncId: 'getUser',
      title: 'Get user',
      description: 'Reads the user {userId}',
    },
    'greeter:wave': { pikkuFuncId: 'greeter:wave', title: 'Wave' },
  }
  const secrets = {
    GREETER_TOKEN: {
      name: 'GREETER_TOKEN',
      displayName: 'Greeter token',
      sourceFile: '/somewhere/node_modules/@x/greeter/dist/secrets.js',
    },
    SLACK: {
      name: 'SLACK',
      displayName: 'Slack',
      description: 'Bot token',
      sourceFile: '/app/src/secrets.ts',
    },
  }
  const functionsFile = JSON.stringify(functions, null, 2)

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'pikku-meta-i18n-'))
    pikkuDir = join(root, '.pikku')
    const addonRoot = join(root, 'node_modules', '@x', 'greeter')
    for (const dir of ['function', 'secrets', 'i18n', 'addon']) {
      await mkdir(join(pikkuDir, dir), { recursive: true })
    }
    await mkdir(join(addonRoot, 'dist', '.pikku', 'addon', 'i18n'), {
      recursive: true,
    })
    await writeFile(join(addonRoot, 'package.json'), '{"name":"@x/greeter"}')
    await writeFile(
      join(pikkuDir, 'function', 'pikku-functions-meta-verbose.gen.json'),
      functionsFile
    )
    await writeFile(
      join(pikkuDir, 'secrets', 'pikku-secrets-meta.gen.json'),
      JSON.stringify(secrets)
    )
    await writeFile(
      join(pikkuDir, 'addon', 'pikku-addons-meta.gen.json'),
      JSON.stringify({ greeter: { package: '@x/greeter', functions: {} } })
    )
    await writeFile(
      join(pikkuDir, 'i18n', 'de.json'),
      JSON.stringify({
        function: { getUser: { title: 'Benutzer abrufen' } },
        secret: { SLACK: { description: 'Bot-Token' } },
        addon: { greeter: { function: { wave: { title: 'Hallo sagen' } } } },
      })
    )
    await writeFile(
      join(pikkuDir, 'i18n', 'de-AT.json'),
      JSON.stringify({ function: { getUser: { title: 'Benutzer holen' } } })
    )
    await writeFile(join(pikkuDir, 'i18n', 'fr.json'), '{ not json')
    await writeFile(
      join(addonRoot, 'dist', '.pikku', 'addon', 'i18n', 'de.json'),
      JSON.stringify({
        function: { wave: { title: 'Winken', description: 'Winkt' } },
        secret: { GREETER_TOKEN: { displayName: 'Greeter-Token' } },
      })
    )
  })

  after(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('no locale returns the generated file, byte for byte', async () => {
    const meta = new LocalMetaService(pikkuDir)
    assert.equal(
      JSON.stringify(await meta.getFunctionsMeta(), null, 2),
      functionsFile
    )
    assert.equal(
      JSON.stringify(await meta.getFunctionsMeta({}), null, 2),
      functionsFile
    )
  })

  test('a locale overlays per key, falling back de-AT → de → English', async () => {
    const meta = new LocalMetaService(pikkuDir)
    const de = await meta.getFunctionsMeta({ locale: 'de' })
    assert.equal(de.getUser!.title, 'Benutzer abrufen')
    assert.equal(de.getUser!.description, 'Reads the user {userId}')
    const deAT = await meta.getFunctionsMeta({ locale: 'de-AT' })
    assert.equal(deAT.getUser!.title, 'Benutzer holen')
    assert.equal(
      JSON.stringify(await meta.getFunctionsMeta(), null, 2),
      functionsFile,
      'a localized read changed the English cache'
    )
  })

  test("an add-on's text is its own translation under the app's override", async () => {
    const meta = new LocalMetaService(pikkuDir)
    const de = await meta.getFunctionsMeta({ locale: 'de' })
    assert.equal(de['greeter:wave']!.title, 'Hallo sagen')
    const overrides = await meta.getMetaOverrides('de')
    assert.deepEqual(overrides.addon?.greeter?.function?.wave, {
      title: 'Hallo sagen',
      description: 'Winkt',
    })
    const secretsDe = await meta.getSecretsMeta({ locale: 'de' })
    assert.equal(secretsDe.GREETER_TOKEN!.displayName, 'Greeter-Token')
    assert.equal(secretsDe.SLACK!.description, 'Bot-Token')
  })

  test('a locale with no file, or a broken one, is English', async () => {
    const meta = new LocalMetaService(pikkuDir)
    assert.equal(
      (await meta.getFunctionsMeta({ locale: 'fr' })).getUser!.title,
      'Get user'
    )
    assert.equal(
      (await meta.getFunctionsMeta({ locale: 'ja' })).getUser!.title,
      'Get user'
    )
  })

  test('clearCache drops the cached translations', async () => {
    const meta = new LocalMetaService(pikkuDir)
    assert.equal(
      (await meta.getFunctionsMeta({ locale: 'it' })).getUser!.title,
      'Get user'
    )
    await writeFile(
      join(pikkuDir, 'i18n', 'it.json'),
      JSON.stringify({ function: { getUser: { title: 'Leggi utente' } } })
    )
    assert.equal(
      (await meta.getFunctionsMeta({ locale: 'it' })).getUser!.title,
      'Get user'
    )
    meta.clearCache()
    assert.equal(
      (await meta.getFunctionsMeta({ locale: 'it' })).getUser!.title,
      'Leggi utente'
    )
  })

  test('an implementation without the locale parameter still satisfies MetaService', () => {
    const legacy: Pick<MetaService, 'getFunctionsMeta' | 'getSecretsMeta'> = {
      getFunctionsMeta: async () => ({}),
      getSecretsMeta: async () => ({}),
    }
    assert.ok(legacy)
  })
})

describe('LocalMetaService translated meta: origin, locale hardening, caches', () => {
  let root: string
  let pikkuDir: string
  const writeJson = (path: string, value: unknown) =>
    writeFile(path, typeof value === 'string' ? value : JSON.stringify(value))

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'pikku-meta-i18n-origin-'))
    pikkuDir = join(root, '.pikku')
    for (const dir of ['function', 'secrets', 'i18n', 'addon']) {
      await mkdir(join(pikkuDir, dir), { recursive: true })
    }
    for (const name of ['one', 'two']) {
      const addonRoot = join(root, 'node_modules', '@x', name)
      await mkdir(join(addonRoot, 'dist', '.pikku', 'addon', 'i18n'), {
        recursive: true,
      })
      await writeJson(join(addonRoot, 'package.json'), { name: `@x/${name}` })
      await writeJson(
        join(addonRoot, 'dist', '.pikku', 'addon', 'i18n', 'de.json'),
        { secret: { TOKEN: { displayName: `Token von ${name}` } } }
      )
    }
    await writeJson(join(pikkuDir, 'addon', 'pikku-addons-meta.gen.json'), {
      one: { package: '@x/one' },
      two: { package: '@x/two' },
    })
    await writeJson(join(pikkuDir, 'secrets', 'pikku-secrets-meta.gen.json'), {
      // declared by add-on two, the one that ends up in the app's meta
      TOKEN: {
        name: 'TOKEN',
        displayName: 'Token',
        sourceFile: join(root, 'node_modules', '@x', 'two', 'dist', 's.js'),
      },
      // the app's own secret shadows an add-on's key
      OTHER: {
        name: 'OTHER',
        displayName: 'Other',
        sourceFile: join(root, 'src', 'secrets.ts'),
      },
    })
    await writeJson(join(root, 'node_modules', '@x', 'one', 'dist', 'x'), '')
    await writeJson(
      join(
        root,
        'node_modules',
        '@x',
        'one',
        'dist',
        '.pikku',
        'addon',
        'i18n',
        'de.json'
      ),
      {
        secret: {
          TOKEN: { displayName: 'Token von one' },
          OTHER: { displayName: 'Fremdes Other' },
        },
      }
    )
    await writeJson(
      join(pikkuDir, 'function', 'pikku-functions-meta-verbose.gen.json'),
      {
        getUser: { pikkuFuncId: 'getUser', title: 'Get user' },
      }
    )
    await writeJson(join(pikkuDir, 'i18n', 'de.json'), {
      function: { getUser: { title: 'Benutzer' } },
    })
    await writeJson(join(pikkuDir, 'i18n', 'de-AT.json'), {
      function: { getUser: { title: 'Benutzer AT' } },
    })
    await writeJson(join(pikkuDir, 'i18n', 'ko.json'), '{ not json')
  })

  after(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('an app secret that shadows an add-on key keeps the app text, and the add-on that declared the entry wins among same keys', async () => {
    const meta = new LocalMetaService(pikkuDir)
    const secrets = await meta.getSecretsMeta({ locale: 'de' })
    assert.equal(secrets.OTHER!.displayName, 'Other')
    assert.equal(secrets.TOKEN!.displayName, 'Token von two')
  })

  test('a locale that is not a tag is English and never touches the file system', async () => {
    const reads: string[] = []
    const meta = new LocalMetaService(pikkuDir)
    const original = meta.readFile.bind(meta)
    meta.readFile = async (path: string) => {
      reads.push(path)
      return original(path)
    }
    for (const bad of [
      '../../etc/passwd',
      '..',
      'de/../x',
      'de.json',
      '',
      ' ',
      'a'.repeat(300),
      'de\u0000',
    ]) {
      const fn = await meta.getFunctionsMeta({ locale: bad })
      assert.equal(fn.getUser!.title, 'Get user')
      assert.deepEqual(await meta.getMetaOverrides(bad), {})
    }
    assert.deepEqual(
      reads.filter((r) => r.startsWith('i18n/')),
      []
    )
  })

  test('locale casing is canonical, so every spelling finds the same file', async () => {
    const meta = new LocalMetaService(pikkuDir)
    for (const spelling of ['de-AT', 'de-at', 'DE-AT', 'de_AT']) {
      assert.equal(
        (await meta.getFunctionsMeta({ locale: spelling })).getUser!.title,
        'Benutzer AT'
      )
    }
    assert.equal(
      (await meta.getFunctionsMeta({ locale: 'DE' })).getUser!.title,
      'Benutzer'
    )
  })

  test('1000 distinct locales do not grow the caches past their bounds', async () => {
    const meta = new LocalMetaService(pikkuDir)
    const letters = 'abcdefghijklmnopqrstuvwxyz'
    let n = 0
    for (const a of letters)
      for (const b of letters)
        for (const c of letters.slice(0, 2)) {
          if (n++ >= 1000) break
          await meta.getFunctionsMeta({ locale: `${a}${b}${c}` })
        }
    assert.ok(n >= 1000)
    const sizes = meta as unknown as {
      metaOverridesCache: Map<string, unknown>
      localizedMetaCache: Map<string, unknown>
    }
    assert.ok(sizes.metaOverridesCache.size <= 64)
    assert.ok(sizes.localizedMetaCache.size <= 512)
  })

  test('a malformed catalog is English, warned about once, and never throws', async () => {
    const warnings: string[] = []
    const meta = new LocalMetaService(pikkuDir, {
      logger: { warn: (m) => warnings.push(m) },
    })
    for (let i = 0; i < 3; i++) {
      assert.equal(
        (await meta.getFunctionsMeta({ locale: 'ko' })).getUser!.title,
        'Get user'
      )
      meta.clearCache()
    }
    assert.equal(warnings.length, 1)
    assert.match(warnings[0]!, /i18n\/ko\.json/)
  })
})

describe('LocalMetaService reads the trigger declarations', () => {
  let pikkuDir: string

  before(async () => {
    pikkuDir = await mkdtemp(join(tmpdir(), 'pikku-meta-trigger-'))
    await mkdir(join(pikkuDir, 'trigger'), { recursive: true })
    await writeFile(
      join(
        pikkuDir,
        'trigger',
        'pikku-trigger-declarations-meta-verbose.gen.json'
      ),
      JSON.stringify({ disabledTriggers: ['off'], listenerSources: ['poller'] })
    )
    await writeFile(
      join(pikkuDir, 'trigger', 'pikku-trigger-wirings-meta.gen.json'),
      JSON.stringify({ on: { name: 'on', pikkuFuncId: 'on' } })
    )
  })

  after(async () => {
    await rm(pikkuDir, { recursive: true, force: true })
  })

  test('the disabled triggers and listener sources come back as written', async () => {
    const declarations = await new LocalMetaService(
      pikkuDir
    ).getTriggerDeclarationsMeta()
    assert.deepEqual(declarations, {
      disabledTriggers: ['off'],
      listenerSources: ['poller'],
    })
  })

  test('the runtime trigger meta stays what it was: no disabled trigger, no extra field', async () => {
    const meta = await new LocalMetaService(pikkuDir).getTriggerMeta()
    assert.deepEqual(meta, { on: { name: 'on', pikkuFuncId: 'on' } })
  })

  test('a build that wrote no declarations reads as none', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'pikku-meta-none-'))
    try {
      assert.deepEqual(
        await new LocalMetaService(empty).getTriggerDeclarationsMeta(),
        { disabledTriggers: [], listenerSources: [] }
      )
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
  })
})
