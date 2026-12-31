import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { wireAddonFile } from '../../../src/functions/commands/install-addon.js'
import {
  confirmGrants,
  grantLines,
} from '../../../src/functions/commands/addon-grants.js'
import {
  addonCamelName,
  addonNeeds,
  addonPackageName,
  addonRequirements,
  addonSource,
  declaredPackages,
  discoverSpec,
  nameToWire,
  requirementLines,
} from '../../../src/functions/commands/addons.js'

const tempApp = () => mkdtempSync(join(tmpdir(), 'pikku-addons-'))

describe('addonSource', () => {
  test('a bare name is a published addon', () => {
    assert.deepEqual(addonSource('stripe', tempApp()), {
      kind: 'package',
      packageName: '@pikku/addon-stripe',
    })
  })

  test('a scoped name is used as it is', () => {
    assert.deepEqual(addonSource('@acme/addon-billing', tempApp()), {
      kind: 'package',
      packageName: '@acme/addon-billing',
    })
  })

  test('a URL, a spec extension or a local path is a spec', () => {
    const root = tempApp()
    mkdirSync(join(root, 'api'))
    writeFileSync(join(root, 'api', 'spec'), '')
    assert.equal(addonSource('https://example.com/openapi', root)?.kind, 'spec')
    assert.equal(addonSource('petstore.yaml', root)?.kind, 'spec')
    assert.equal(addonSource('./petstore', root)?.kind, 'spec')
    assert.equal(addonSource('api/spec', root)?.kind, 'spec')
  })

  test('a domain-qualified name is a registry OpenAPI', () => {
    const root = tempApp()
    assert.deepEqual(
      addonSource('amazonaws.com:applicationcostprofiler', root),
      { kind: 'registry', name: 'amazonaws.com:applicationcostprofiler' }
    )
    assert.deepEqual(addonSource('stripe.com', root), {
      kind: 'registry',
      name: 'stripe.com',
    })
  })

  test('a scoped package with a dot is still a package', () => {
    assert.deepEqual(addonSource('@acme.io/addon-billing', tempApp()), {
      kind: 'package',
      packageName: '@acme.io/addon-billing',
    })
  })

  test('a registry-shaped name that exists on disk is a spec', () => {
    const root = tempApp()
    writeFileSync(join(root, 'stripe.com'), '')
    assert.equal(addonSource('stripe.com', root)?.kind, 'spec')
  })

  test('no argument finds specs/api-spec.*', () => {
    const root = tempApp()
    assert.equal(addonSource(undefined, root), undefined)
    mkdirSync(join(root, 'specs'))
    writeFileSync(join(root, 'specs', 'api-spec.json'), '{}')
    assert.deepEqual(addonSource(undefined, root), {
      kind: 'spec',
      spec: join(root, 'specs', 'api-spec.json'),
    })
    assert.equal(discoverSpec(root), join(root, 'specs', 'api-spec.json'))
  })
})

describe('names', () => {
  test('package and wiring names', () => {
    assert.equal(addonPackageName('addon-google-sheets'), 'addon-google-sheets')
    assert.equal(
      addonPackageName('google-sheets'),
      '@pikku/addon-google-sheets'
    )
    assert.equal(addonCamelName('@pikku/addon-google-sheets'), 'googleSheets')
    assert.equal(addonCamelName('pikku-addon-stripe'), 'stripe')
  })
})

describe('addonRequirements', () => {
  test('reads secrets, variables and credentials from the addon meta', () => {
    const dir = tempApp()
    const meta = join(dir, 'dist', '.pikku', 'addon')
    for (const kind of ['secrets', 'variables', 'credentials'])
      mkdirSync(join(meta, kind), { recursive: true })
    writeFileSync(
      join(meta, 'secrets', 'pikku-secrets-meta.gen.json'),
      JSON.stringify({ api_key: { secretId: 'ASSEMBLYAI_API_KEY' } })
    )
    writeFileSync(
      join(meta, 'variables', 'pikku-variables-meta.gen.json'),
      JSON.stringify({ region: { variableId: 'ASSEMBLYAI_REGION' } })
    )
    writeFileSync(
      join(meta, 'credentials', 'pikku-credentials-meta.gen.json'),
      JSON.stringify({ assemblyai: { name: 'assemblyai' } })
    )
    const requirements = addonRequirements(dir)
    assert.deepEqual(requirements, {
      secrets: ['ASSEMBLYAI_API_KEY'],
      variables: ['ASSEMBLYAI_REGION'],
      credentials: ['assemblyai'],
    })
    assert.equal(requirementLines(requirements)[0], 'Fill these in:')
  })

  test('nothing declared', () => {
    const dir = tempApp()
    mkdirSync(join(dir, 'dist', '.pikku', 'addon'), { recursive: true })
    assert.deepEqual(requirementLines(addonRequirements(dir)), [
      'Nothing to fill in.',
    ])
  })

  test('not built yet', () => {
    assert.equal(addonRequirements(tempApp()), undefined)
    assert.match(requirementLines(undefined)[0]!, /Not built yet/)
  })
})

describe('addonNeeds', () => {
  test('reads the addons a package declares in pikku.uses', () => {
    const dir = tempApp()
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'a', pikku: { uses: ['@pikku/addon-crm'] } })
    )
    assert.deepEqual(addonNeeds(dir), ['@pikku/addon-crm'])
  })

  test('is empty when the package declares none', () => {
    const dir = tempApp()
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'a' }))
    assert.deepEqual(addonNeeds(dir), [])
  })
})

describe('nameToWire', () => {
  const packageName = '@pikku/addon-valkey'
  const wired = [{ name: 'valkey', packageName }]
  const problem = (...args: Parameters<typeof nameToWire>) => {
    const result = nameToWire(...args)
    return 'problem' in result ? result.problem : undefined
  }

  test('the first takes its name from the package, or the one given', () => {
    assert.deepEqual(nameToWire(packageName, undefined, []), { name: 'valkey' })
    assert.deepEqual(nameToWire(packageName, 'sessions', []), {
      name: 'sessions',
    })
  })

  test('a second one needs a name of its own', () => {
    assert.match(
      problem(packageName, undefined, wired)!,
      /already wired as valkey\..*--name/
    )
    assert.deepEqual(nameToWire(packageName, 'sessions', wired), {
      name: 'sessions',
    })
  })

  test('a taken or unusable name is refused', () => {
    assert.match(problem(packageName, 'valkey', wired)!, /already used/)
    assert.match(
      problem('@acme/addon-valkey', undefined, wired)!,
      /already used by @pikku\/addon-valkey/
    )
    assert.match(problem(packageName, '../x', [])!, /letters and digits/)
  })
})

describe('declaredPackages', () => {
  test('reads every dependency field, and nothing without a package.json', () => {
    const root = tempApp()
    assert.deepEqual([...declaredPackages(root)], [])
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ dependencies: { a: '1' }, devDependencies: { b: '1' } })
    )
    assert.deepEqual([...declaredPackages(root)], ['a', 'b'])
  })
})

describe('wireAddonFile uses', () => {
  const base = {
    projectRoot: '',
    srcDir: '',
    name: 'mail',
    camelName: 'mail',
    pascalName: 'mail',
    screamingName: 'mail',
    packageName: '@pikku/addon-mail',
    addonDir: '',
    inWorkspace: false,
    mode: 'none' as const,
    functions: {},
  }

  test('maps each needed package to the name it is wired under', () => {
    assert.match(
      wireAddonFile({ ...base, uses: { '@pikku/addon-crm': 'crm' } }),
      /uses: \{ '@pikku\/addon-crm': 'crm' \},/
    )
  })

  test('writes no uses when nothing is needed', () => {
    assert.doesNotMatch(wireAddonFile(base), /uses/)
  })
})

describe('add-on grants', () => {
  const lines = grantLines([
    {
      name: 'mail',
      uses: { '@pikku/addon-stripe': 'stripe', '@pikku/addon-crm': 'crm' },
    },
    { name: 'stripe', uses: {} },
  ])

  test('each dependency is named in plain words', () => {
    assert.deepEqual(lines, ['mail can use stripe', 'mail can use crm'])
  })

  test('an add-on that needs nothing has nothing to confirm', async () => {
    let asked = false
    const decision = await confirmGrants([], {
      interactive: true,
      ask: async () => ((asked = true), false),
    })
    assert.equal(decision, 'proceed')
    assert.equal(asked, false)
  })

  test('confirming proceeds', async () => {
    assert.equal(
      await confirmGrants(lines, { interactive: true, ask: async () => true }),
      'proceed'
    )
  })

  test('declining stops', async () => {
    assert.equal(
      await confirmGrants(lines, { interactive: true, ask: async () => false }),
      'declined'
    )
  })

  test('--yes skips the question', async () => {
    let asked = false
    const decision = await confirmGrants(lines, {
      yes: true,
      interactive: true,
      ask: async () => ((asked = true), false),
    })
    assert.equal(decision, 'proceed')
    assert.equal(asked, false)
  })

  test('with no terminal and no --yes it refuses and never asks', async () => {
    let asked = false
    const decision = await confirmGrants(lines, {
      interactive: false,
      ask: async () => ((asked = true), true),
    })
    assert.equal(decision, 'needs-confirmation')
    assert.equal(asked, false)
  })
})
