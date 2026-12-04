import assert from 'node:assert'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  hasStaleImport,
  repairStaleLeaves,
  repairStubScenarioBarrel,
} from '../../src/utils/stale-leaves.js'
import { serializeScenarioStubTypes } from '../../src/functions/wirings/workflow/serialize-scenario-types.js'

const project = (variables: string, leaf: string) => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-stale-'))
  mkdirSync(join(root, 'src'))
  mkdirSync(join(root, '.pikku/variables'), { recursive: true })
  writeFileSync(join(root, 'src/variables.ts'), variables)
  const file = join(root, '.pikku/variables/pikku-variables.gen.ts')
  writeFileSync(file, leaf)
  return file
}

const leaf = (name: string) =>
  `import type { z } from 'zod'
import './meta.gen.json' with { type: 'json' }
import { ${name} } from '../../src/variables.js'
export const m = 1
`

const logger = { debug() {}, info() {} } as any

test('an import the source still exports is not stale', () => {
  const file = project(`export const A = 1`, leaf('A'))
  assert.equal(hasStaleImport(file), false)
})

test('a removed export is stale', () => {
  const file = project(`export const B = 1`, leaf('A'))
  assert.equal(hasStaleImport(file), true)
})

test('a removed source file is stale', () => {
  const file = project('', leaf('A').replace('variables.js', 'gone.js'))
  assert.equal(hasStaleImport(file), true)
})

test('a re-export is taken on trust, and every export form counts', () => {
  const trusted = project(`export * from './other.js'`, leaf('A'))
  assert.equal(hasStaleImport(trusted), false)
  const named = project(`const a = 1\nexport { a as A }`, leaf('A'))
  assert.equal(hasStaleImport(named), false)
})

test('a multi-line export block and a renamed import count', () => {
  const block = project(`const a = 1\nexport {\n  a as A,\n}`, leaf('A'))
  assert.equal(hasStaleImport(block), false)
  const renamed = project(`export const A = 1`, leaf('A as B'))
  assert.equal(hasStaleImport(renamed), false)
})

test('a missing leaf is not stale', () => {
  assert.equal(hasStaleImport('/nowhere/leaf.gen.ts'), false)
})

test('a stale leaf is rewritten with nothing left to import', async () => {
  const file = project(`export const B = 1`, leaf('A'))
  await repairStaleLeaves(logger, { variablesFile: file, packageMappings: {} })
  assert.doesNotMatch(readFileSync(file, 'utf8'), /src\/variables/)
  assert.equal(hasStaleImport(file), false)
})

test('a healthy leaf is left alone', async () => {
  const file = project(`export const A = 1`, leaf('A'))
  await repairStaleLeaves(logger, { variablesFile: file, packageMappings: {} })
  assert.equal(readFileSync(file, 'utf8'), leaf('A'))
})

const events = (declaration: string) => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-stale-'))
  mkdirSync(join(root, 'src/scaffold'), { recursive: true })
  writeFileSync(join(root, 'src/analytics.ts'), declaration)
  writeFileSync(
    join(root, 'src/scaffold/analytics.schemas.gen.ts'),
    `import { analyticsEvents as events0 } from '../analytics.js'
export const a = events0['signed_up'].shape
`
  )
  return {
    root,
    analyticsFile: join(root, 'src/scaffold/analytics.gen.ts'),
    schemasFile: join(root, 'src/scaffold/analytics.schemas.gen.ts'),
  }
}

const declares = (body: string) =>
  `export const analyticsEvents = defineAnalyticsEvents({\n${body}\n})\n`

test('an event still declared is not stale', () => {
  const { schemasFile } = events(declares(`  signed_up: z.object({}),`))
  assert.equal(hasStaleImport(schemasFile), false)
})

test('a shorthand or quoted event still counts as declared', () => {
  const shorthand = events(declares(`  signed_up,`))
  assert.equal(hasStaleImport(shorthand.schemasFile), false)
  const quoted = events(declares(`  'signed_up': z.object({}),`))
  assert.equal(hasStaleImport(quoted.schemasFile), false)
})

test('a removed event is stale', () => {
  const { schemasFile } = events(declares(`  page_viewed: z.object({}),`))
  assert.equal(hasStaleImport(schemasFile), true)
})

test('an event left only in a comment is stale', () => {
  const { schemasFile } = events(
    `/** signed_up: a placeholder, like \`signed_up\`, */\n// signed_up: old\n` +
      declares(`  page_viewed: z.object({}),`)
  )
  assert.equal(hasStaleImport(schemasFile), true)
})

test('a stale analytics schemas module is removed, a current one kept', async () => {
  const stale = events(declares(`  page_viewed: z.object({}),`))
  await repairStaleLeaves(logger, {
    analyticsFile: stale.analyticsFile,
    packageMappings: {},
  })
  assert.equal(existsSync(stale.schemasFile), false)

  const current = events(declares(`  signed_up: z.object({}),`))
  await repairStaleLeaves(logger, {
    analyticsFile: current.analyticsFile,
    packageMappings: {},
  })
  assert.equal(existsSync(current.schemasFile), true)
})

test('custom types go with a stale analytics module and stay otherwise', async () => {
  const run = async (body: string) => {
    const { root, analyticsFile } = events(declares(body))
    const customTypesDeclarationFile = join(root, 'custom-types.gen.d.ts')
    writeFileSync(customTypesDeclarationFile, 'export type Old = 1\n')
    await repairStaleLeaves(logger, {
      analyticsFile,
      customTypesDeclarationFile,
      packageMappings: {},
    })
    return existsSync(customTypesDeclarationFile)
  }
  assert.equal(await run(`  page_viewed: z.object({}),`), false)
  assert.equal(await run(`  signed_up: z.object({}),`), true)
})

test('event names with regex characters are matched as text', () => {
  const read = (key: string) => `${leaf('A')}export const k = A['${key}']\n`
  assert.equal(
    hasStaleImport(project(`export const A = { 'user(': 1 }`, read('user('))),
    false
  )
  assert.equal(
    hasStaleImport(
      project(`export const A = { userXcreated: 1 }`, read('user.created'))
    ),
    true
  )
})

const STEP = `export const opens = pikkuScenarioStep({})`

const scenarioProject = (
  barrel: string | undefined,
  installed: boolean,
  source = STEP
) => {
  const root = mkdtempSync(join(tmpdir(), 'pikku-stub-barrel-'))
  mkdirSync(join(root, 'node_modules'))
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src/app.ts'), source)
  if (installed) {
    mkdirSync(join(root, 'node_modules/@pikku/test'), { recursive: true })
    writeFileSync(
      join(root, 'node_modules/@pikku/test/package.json'),
      JSON.stringify({ name: '@pikku/test' })
    )
  }
  const config = (dir: string) => ({
    outDir: join(dir, '.pikku'),
    scenarioTypesFile: join(dir, '.pikku/scenarios/types.gen.ts'),
    functionTypesFile: join(dir, '.pikku/function/types.gen.ts'),
    middlewareTypesFile: join(dir, '.pikku/middleware/types.gen.ts'),
    workflowTypesFile: join(dir, '.pikku/workflow/types.gen.ts'),
    scenarioStepMapDeclarationFile: join(dir, '.pikku/scenarios/steps.gen.ts'),
    virtualUsersWiringFile: join(dir, '.pikku/scenarios/users.gen.ts'),
    packageMappings: {},
    rootDir: root,
    sourceDirs: ['.'],
    ignoreFiles: ['**/node_modules/**'],
  })
  const write = (dir: string) => {
    if (barrel === undefined) return
    mkdirSync(join(dir, '.pikku/scenarios'), { recursive: true })
    writeFileSync(config(dir).scenarioTypesFile, barrel)
  }
  const read = (dir: string) =>
    existsSync(config(dir).scenarioTypesFile)
      ? readFileSync(config(dir).scenarioTypesFile, 'utf8')
      : undefined
  return { root, config: config(root), write, read }
}

const stub = serializeScenarioStubTypes('./users.gen.js')

test('a stub scenario barrel is replaced before the inspection imports step files', async () => {
  const { root, config, write, read } = scenarioProject(stub, true)
  write(root)
  await repairStubScenarioBarrel(logger, config)
  assert.match(read(root)!, /export function pikkuScenarioStep\b/)
  assert.match(read(root)!, /from '\.\.\/function\/types\.gen\.js'/)
})

test('a stub stays where no source names a scenario definer', async () => {
  const { root, config, write, read } = scenarioProject(
    stub,
    true,
    `export const pikkuScenarioResetStubs = pikkuFunc({})`
  )
  write(root)
  await repairStubScenarioBarrel(logger, config)
  assert.equal(read(root), stub)
})

test('every scenario definer counts', async () => {
  for (const definer of [
    'pikkuScenario',
    'pikkuFeature',
    'pikkuPlatformScenarioStep',
    'pikkuAddonScenarioStep',
  ]) {
    const { root, config, write, read } = scenarioProject(
      stub,
      true,
      `export const mine = ${definer}<In, Out>({})`
    )
    write(root)
    await repairStubScenarioBarrel(logger, config)
    assert.notEqual(read(root), stub, definer)
  }
})

test('a stub stays where the test package does not resolve', async () => {
  const { root, config, write, read } = scenarioProject(stub, false)
  write(root)
  await repairStubScenarioBarrel(logger, config)
  assert.equal(read(root), stub)
})

test('a missing barrel is not written, and a full one is left alone', async () => {
  const missing = scenarioProject(undefined, true)
  await repairStubScenarioBarrel(logger, missing.config)
  assert.equal(missing.read(missing.root), undefined)

  const full = scenarioProject('export const mine = 1', true)
  full.write(full.root)
  await repairStubScenarioBarrel(logger, full.config)
  assert.equal(full.read(full.root), 'export const mine = 1')
})

test('from a root, the stub in the main package is replaced too', async () => {
  const { root, config, write, read } = scenarioProject(stub, true)
  const main = join(root, 'packages/functions')
  write(main)
  await repairStubScenarioBarrel(logger, {
    ...config,
    mainPackage: { dir: main },
  })
  assert.match(read(main)!, /export function pikkuScenarioStep\b/)
})
