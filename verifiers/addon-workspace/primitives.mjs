import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = mkdtempSync(join(import.meta.dirname, '.primitive-'))
const cli = resolve(import.meta.dirname, '../../packages/cli/dist/bin/pikku.js')
const tsc = resolve(import.meta.dirname, '../../node_modules/.bin/tsc')
const manifest = 'primitive/pikku-primitives-meta.gen.json'
const write = (dir, file, value) =>
  writeFileSync(
    join(dir, file),
    typeof value === 'string' ? value : JSON.stringify(value)
  )
const run = (cwd, ...args) =>
  execFileSync(process.execPath, [cli, ...args], { cwd, stdio: 'pipe' })
const project = (name, source, addon = false) => {
  const dir = join(root, name)
  mkdirSync(join(dir, 'src'), { recursive: true })
  write(dir, 'package.json', {
    name,
    version: '1.0.0',
    type: 'module',
    exports: {
      '.': './dist/src/index.js',
      './.pikku/*': './dist/.pikku/addon/*',
    },
  })
  write(dir, 'pikku.config.json', {
    tsconfig: './tsconfig.json',
    ...(addon
      ? { addon: { displayName: name } }
      : { backends: { api: { filter: {} } } }),
  })
  write(dir, 'tsconfig.json', {
    compilerOptions: {
      module: 'NodeNext',
      target: 'ES2022',
      strict: true,
      skipLibCheck: true,
      rootDir: '.',
      outDir: 'dist',
      declaration: true,
    },
    include: [
      'src/**/*.ts',
      'types/**/*.ts',
      '.pikku/addon/pikku-package.gen.ts',
    ],
  })
  mkdirSync(join(dir, 'types'))
  write(
    dir,
    'types/application-types.d.ts',
    readFileSync(
      join(import.meta.dirname, 'types/application-types.d.ts'),
      'utf8'
    ) +
      '\nexport interface CreateSingletonServices {}\nexport interface CreateWireServices {}'
  )
  write(dir, 'src/index.ts', source)
  return dir
}

try {
  const addon = project(
    'knowledge',
    `
    import {definePrimitive, defineSystem} from '@pikku/core/primitive'
    import {z} from 'zod'
    const DetectorConfig = z.object({name:z.string(),detect:z.custom<(text:string)=>boolean>()})
    export const defineDetector = definePrimitive({
      kind:'detector', schema: DetectorConfig, register:{service:'detectors'}
    })
    const ExtractorConfig = z.object({
      input: z.custom<{name:string}>(),
      produces: z.array(z.custom<{name:string}>()),
      func: z.custom<() => string>(),
      description: z.string()
    })
    export const provenance = {name:'provenance'}
    const RecallConfig = z.object({input:z.custom<{name:string}>(), workflow:z.custom<() => Promise<string>>()})
    export const defineRecall = definePrimitive({
      kind:'recall', schema:RecallConfig, extends:defineSystem,
      defaults:{produces:[provenance]},
      map:{requires:{wrap:'input'}, workflow:{from:'workflow'}}
    })
    export const defineExtractor = definePrimitive({
      kind: 'extractor', schema: ExtractorConfig, extends: defineSystem,
      map: {requires: {wrap: 'input'}, produces: {from: 'produces'}, func: {from: 'func'}}
    })
  `,
    true
  )
  run(addon, 'all')
  const built = JSON.parse(
    readFileSync(join(addon, '.pikku/addon', manifest), 'utf8')
  )
  assert.equal(built.primitives.defineExtractor.kind, 'extractor')
  execFileSync(tsc, [], { cwd: addon })
  run(addon, 'dist')
  const app = project(
    'consumer',
    `
    import {defineExtractor as extract,defineRecall} from 'knowledge'
    import {defineWorld,defineSystem} from '@pikku/core/primitive'
    const conversation = {name:'conversation'}
    const provenance = {name:'decision'}
    const trace = async () => 'source'
    export const sources = defineRecall({input:provenance,workflow:trace})
    const extractDecisions = () => 'decision'
    export const decisions = extract({
      input: conversation, produces: [provenance], func: extractDecisions,
      description: 'Decisions in a chat'
    })
    export const direct = defineSystem({requires:[conversation],produces:[provenance],func:extractDecisions})
    export const knowledge = defineWorld({systems:[direct,sources,decisions]})
  `
  )
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(addon, join(app, 'node_modules/knowledge'), 'junction')
  execFileSync(tsc, [], { cwd: app })
  const entry = join(addon, 'dist/src/index.js')
  const js = readFileSync(entry, 'utf8')
  writeFileSync(entry, "throw new Error('Inspector executed addon code')")
  run(app, 'all')
  const meta = JSON.parse(readFileSync(join(app, '.pikku', manifest), 'utf8'))
  assert.deepEqual(meta.worlds.knowledge.systems, [
    'direct',
    'sources',
    'decisions',
  ])
  assert.deepEqual(
    meta.declarations.direct.system,
    meta.declarations.decisions.system
  )
  const { kind, config, system } = meta.declarations.decisions
  assert.equal(kind, 'extractor')
  assert.equal(config.description, 'Decisions in a chat')
  assert.deepEqual(system.requires, [config.input])
  assert.deepEqual(system.produces, config.produces)
  assert.equal(system.func.local, 'extractDecisions')
  const { requires, produces } = meta.declarations.sources.system
  assert.deepEqual(requires[0], {
    owner: 'consumer',
    module: 'src/index.ts',
    local: 'provenance',
  })
  assert.deepEqual(produces[0], {
    owner: 'knowledge',
    module: 'src/index.ts',
    export: 'provenance',
  })
  writeFileSync(entry, js)
  const { decisions, sources, knowledge } = await import(
    pathToFileURL(join(app, 'dist/src/index.js')).href
  )
  assert.equal(knowledge.systems[1], sources)
  assert.ok(Object.isFrozen(knowledge.systems))
  assert.equal(decisions.requires[0].name, 'conversation')
  assert.equal(decisions.func(), 'decision')
  assert.equal(sources.requires[0], decisions.produces[0])
  assert.equal(sources.produces[0].name, 'provenance')
  assert.equal(await sources.workflow(), 'source')
  const finance = project(
    'finance',
    `
    import {defineDetector as declare} from 'knowledge'
    const detect = (text:string) => text.includes('synthetic')
    export const iban = declare({name:'iban',detect:detect})
  `,
    true
  )
  mkdirSync(join(finance, 'node_modules'))
  symlinkSync(addon, join(finance, 'node_modules/knowledge'), 'junction')
  run(finance, 'all')
  const metaFile = join(finance, '.pikku/addon', manifest)
  const { registrations, declarations } = JSON.parse(
    readFileSync(metaFile, 'utf8')
  )
  assert.equal(registrations.iban.config.name, 'iban')
  assert.deepEqual(declarations, {})
  execFileSync(tsc, [], { cwd: finance })
  run(finance, 'dist')
  symlinkSync(finance, join(app, 'node_modules/finance'), 'junction')
  write(
    app,
    'src/index.ts',
    `
    import {wireAddon} from '#pikku/addon'
    wireAddon({name:'tools',package:'finance'})
    wireAddon({name:'team',package:'knowledge',registrations:{defineDetector:['tools']}})
  `
  )
  run(app, 'all')
  const install = readFileSync(
    join(app, '.pikku/addon/pikku-addon-types.gen.ts'),
    'utf8'
  )
  assert.match(install, /"defineDetector"\?: readonly \("tools"\)\[\]/)
  write(
    app,
    'src/index.ts',
    `
    import { wireAddon } from '../.pikku/addon/pikku-addon-types.gen.js'
    wireAddon({name:'team',package:'knowledge',registrations:{defineDetector:['tools']}})
    // @ts-expect-error a namespace that does not publish this primitive
    wireAddon({name:'team',package:'knowledge',registrations:{defineDetector:['team']}})
  `
  )
  execFileSync(tsc, [], { cwd: app })
  for (const dir of [addon, finance]) {
    await import(
      pathToFileURL(join(dir, 'dist/.pikku/addon/pikku-package.gen.js')).href
    )
  }
  const { pikkuState } = await import('@pikku/core/state')
  const { wireAddon } = await import('@pikku/core/addon')
  const {
    getOrCreatePackageSingletonServices: load,
    addonInstanceForNamespace,
  } = await import('../../packages/core/dist/wirings/addon/addon-runner.js')
  const instance = (name) =>
    load(
      'knowledge',
      { config: {} },
      addonInstanceForNamespace(name, 'knowledge')
    )
  let attempts = 0
  pikkuState('knowledge', 'package', 'factories', {
    createSingletonServices: async () => {
      attempts++
      const entries = []
      return { detectors: { entries, register: (d) => entries.push(d) } }
    },
  })
  wireAddon({ name: 'tools', package: 'finance' })
  wireAddon({ name: 'private', package: 'knowledge' })
  wireAddon({
    name: 'team',
    package: 'knowledge',
    registrations: { defineDetector: ['tools'] },
  })
  const [a, b] = await Promise.all([instance('team'), instance('team')])
  assert.equal(a, b)
  assert.equal(attempts, 1)
  assert.equal(a.detectors.entries.length, 1)
  assert.equal(a.detectors.entries[0].detect('synthetic'), true)
  assert.deepEqual((await instance('private')).detectors.entries, [])
  wireAddon({
    name: 'bad',
    package: 'knowledge',
    registrations: { defineDetector: ['tools', 'tools'] },
  })
  await assert.rejects(instance('bad'), /Duplicate registration/)
  wireAddon({
    name: 'bad',
    package: 'knowledge',
    registrations: { defineDetector: ['tools'] },
  })
  assert.equal((await instance('bad')).detectors.entries.length, 1)
  wireAddon({
    name: 'missing',
    package: 'knowledge',
    registrations: { defineDetector: ['unknown'] },
  })
  await assert.rejects(instance('missing'), /Expected local addon/)
  wireAddon({
    name: 'wrong',
    package: 'knowledge',
    registrations: { defineDetector: ['private'] },
  })
  await assert.rejects(instance('wrong'), /declares no/)
  // The last provider can disappear between two builds without a clean.
  write(finance, 'src/index.ts', 'export const empty = true')
  run(finance, 'all')
  execFileSync(tsc, [], { cwd: finance })
  run(finance, 'dist')
  const output = join(finance, 'dist/.pikku/addon/pikku-package.gen.js')
  if (existsSync(output)) {
    assert.doesNotMatch(readFileSync(output, 'utf8'), /iban/)
  }
  write(app, 'src/index.ts', 'export const empty = true')
  run(app, 'all')
  assert.equal(existsSync(join(app, '.pikku', manifest)), false)
  write(addon, 'src/index.ts', 'export const empty = true')
  run(addon, 'all')
  run(addon, 'dist')
  const rebuilt = JSON.parse(
    readFileSync(join(addon, 'dist/.pikku/addon', manifest), 'utf8')
  )
  assert.deepEqual(rebuilt.primitives, {})
  console.log(
    '✓ addon metadata, aliased import without activation and executable system'
  )
} finally {
  rmSync(root, { recursive: true, force: true })
}
