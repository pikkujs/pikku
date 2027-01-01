import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { inspectPrimitives } from '../../src/primitive/inspect.js'
import { PRIMITIVE_FILE } from '../../src/primitive/path.js'
import { getInitialInspectorState } from '../../src/initial-state.js'
import {
  serializeInspectorState,
  deserializeInspectorState,
} from '../../src/utils/serialize-inspector-state.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pikku-primitive-'))
  const file = join(root, 'src.ts')
  const inspect = (code: string) => {
    writeFileSync(file, code)
    return inspectPrimitives(root, [file])
  }
  const install = (metadata: unknown) => {
    const dir = join(root, 'node_modules/@test/knowledge')
    mkdirSync(join(dir, '.pikku/primitive'), { recursive: true })
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: '@test/knowledge',
        exports: { './.pikku/*': './.pikku/*' },
      })
    )
    writeFileSync(join(dir, '.pikku', PRIMITIVE_FILE), JSON.stringify(metadata))
  }
  return {
    root,
    inspect,
    install,
    close: () => rmSync(root, { recursive: true, force: true }),
  }
}

const addon = `
import {definePrimitive as primitive,defineSystem as system} from '@pikku/core/primitive'
import {reviewFlow as review} from '@test/workflows'
export const defineReview = primitive({
  kind:'review', schema:ReviewSchema, extends:system, subpath:'./review',
  defaults:{workflow:review, produces:[verdict]},
  map:{requires:{wrap:'input'}}
})
`
const app = `
import {defineReview as wrong} from '@test/knowledge'
import {defineReview as unrelated} from 'other-package'
import {defineReview as check} from '@test/knowledge/review'
import {document as content} from 'content'
export const ignored = wrong({})
export const other = unrelated({})
export const review = check({input:content,notes:'Compare the two revisions'})
`

test('only matches the package, subpath and named export and preserves original references', () => {
  const f = fixture()
  try {
    f.install(f.inspect(addon))
    const result = f.inspect(app)!
    assert.deepEqual(Object.keys(result.declarations), ['review'])
    const { system, config, origin } = result.declarations.review
    assert.deepEqual(origin, {
      module: '@test/knowledge/review',
      export: 'defineReview',
    })
    assert.deepEqual(system.workflow, {
      module: '@test/workflows',
      export: 'reviewFlow',
    })
    assert.deepEqual(system.requires, [
      { module: 'content', export: 'document' },
    ])
    assert.equal(config.notes, 'Compare the two revisions')
    const state = getInitialInspectorState(f.root)
    state.primitives = result
    assert.deepEqual(
      deserializeInspectorState(serializeInspectorState(state)).primitives,
      result
    )
    assert.equal(
      f.inspect(
        "import {definePrimitive} from 'somewhere';export const x=definePrimitive({})"
      ),
      undefined
    )
  } finally {
    f.close()
  }
})

test('rejects duplicate bindings, expressions, missing fields and incompatible manifests', () => {
  const f = fixture()
  try {
    assert.throws(
      () =>
        f.inspect(addon.replace('schema:ReviewSchema', 'schema:z.object({})')),
      /named schema/
    )
    assert.throws(
      () => f.inspect(addon.replace('map:{', 'map:{workflow:{from:"flow"},')),
      /exactly once/
    )
    assert.throws(
      () => f.inspect(addon.replace('extends:system', 'extends:other')),
      /Expected defineSystem/
    )
    f.install(f.inspect(addon))
    assert.throws(
      () => f.inspect(app.replace('input:content', 'input:getContent()')),
      /static primitive/
    )
    assert.throws(
      () => f.inspect(app.replace('input:content', '...config')),
      /named primitive/
    )
    assert.throws(
      () => f.inspect(app.replace('input:content', 'content')),
      /Missing primitive field/
    )
    f.install({ version: 2, primitives: {} })
    assert.throws(() => f.inspect(app), /version/)
  } finally {
    f.close()
  }
})

test('fixed worlds only reference systems declared before them in this module', () => {
  const f = fixture()
  try {
    const header = `
      import {defineWorld as world,defineSystem} from '@pikku/core/primitive'
      export const watch=defineSystem({requires:[],produces:[],workflow:run})
    `
    const inspect = (list: string) =>
      f.inspect(header + 'export const stages=world({systems:' + list + '})')
    assert.deepEqual(inspect('[watch]')?.worlds?.stages.systems, ['watch'])
    assert.throws(() => inspect('[watch,watch]'), /Duplicate system watch/)
    assert.throws(
      () => inspect('[missing]'),
      /previously exported system.*missing/
    )
    assert.throws(() => inspect('[launch()]'), /previously exported system/)
    assert.throws(() => inspect('dynamic'), /literal systems array/)
    assert.throws(() => inspect('[...others]'), /previously exported system/)
  } finally {
    f.close()
  }
})

import { validateWorld } from '@pikku/core/primitive'

const systemHeader = `
import {defineWorldSystems as group, wireWorld as wire, defineSystem} from '@pikku/core/primitive'
export const score=defineSystem({requires:[text],produces:[tone],func:read})
export const report=defineSystem({requires:[tone],produces:[summary],workflow:publish})
`
test('validates at the application boundary and persists a reusable graph', () => {
  const f = fixture()
  try {
    const run = (systems: string, inputs = 'text') =>
      f.inspect(
        systemHeader +
          'export const writing=group({score})\nwire({inputs:[' +
          inputs +
          '],systems:{' +
          systems +
          '}})'
      )
    const meta = run('report, nested:{writing}')!
    const state = getInitialInspectorState(f.root)
    state.primitives = meta
    const graph = deserializeInspectorState(serializeInspectorState(state))
      .primitives!.world!
    assert.deepEqual(graph.levels, [['nested.writing.score'], ['report']])
    assert.throws(
      () => validateWorld(graph, ['nested']),
      /report.*tone.*disabled/
    )
    assert.throws(() => run('report'), /Missing input.*report.*tone/)
    assert.throws(() => run('score,report', ''), /Missing input.*score.*text/)
    assert.throws(() => run('score,writing'), /Duplicate system/)
    assert.throws(() => run('other'), /Unknown world system/)
    assert.throws(() => run('...dynamic'), /Expected named/)
    assert.throws(
      () =>
        f.inspect(
          systemHeader +
            'wire({inputs:[text],systems:{score}})\nwire({inputs:[text],systems:{score}})'
        ),
      /Only one wireWorld/
    )
    assert.throws(
      () =>
        f.inspect(
          systemHeader.replace('requires:[text]', 'requires:[summary]') +
            'wire({inputs:[],systems:{score,report}})'
        ),
      /cycle/
    )
    assert.throws(
      () =>
        f.inspect(
          systemHeader + 'export const a=group({b})\nexport const b=group({a})'
        ),
      /Cyclic system group/
    )
  } finally {
    f.close()
  }
})

test('links local aliases and exported addon groups across modules, without running code', () => {
  const f = fixture()
  const addonDir = fixture()
  try {
    writeFileSync(
      join(addonDir.root, 'package.json'),
      JSON.stringify({
        name: '@test/knowledge',
        exports: {
          './writing': './dist/writing.js',
          './inputs': './dist/inputs.js',
        },
      })
    )
    const file = join(addonDir.root, 'writing.ts')
    const inputs = join(addonDir.root, 'inputs.ts')
    writeFileSync(
      inputs,
      "import {defineComponent} from '@pikku/core/primitive'\nexport const text=defineComponent({name:'text',schema:String})"
    )
    writeFileSync(
      file,
      systemHeader +
        "import {text} from './inputs.js'\nexport const writing=group({score,report})\nthrow Error('do not run')"
    )
    f.install(inspectPrimitives(addonDir.root, [file, inputs]))

    const app = `
      import {wireWorld} from '@pikku/core/primitive'
      import {writing as local} from '@test/knowledge/writing'
      import {text as input} from '@test/knowledge/inputs'
      export const appWorld=wireWorld({inputs:[input],systems:{local}})
    `
    assert.deepEqual(f.inspect(app)!.world!.levels, [
      ['local.score'],
      ['local.report'],
    ])
    assert.throws(
      () => f.inspect(app.replace('/writing', '/unrelated')),
      /Unknown addon/
    )
    assert.throws(
      () => f.inspect(app.replace('/inputs', '/unrelated')),
      /Missing input/
    )
  } finally {
    f.close()
    addonDir.close()
  }
})

test('finds an addon group behind any import condition, and says what to change when it cannot', () => {
  const group =
    systemHeader +
    "import {text} from './inputs.js'\nexport const writing=group({score})"
  const app = `
    import {wireWorld} from '@pikku/core/primitive'
    import {writing} from '@test/knowledge/writing'
    import {text} from '@test/knowledge/inputs'
    export const appWorld=wireWorld({inputs:[text],systems:{writing}})
  `
  const levels = (exportOf: (file: string) => unknown, source = group) => {
    const f = fixture()
    const addon = fixture()
    try {
      writeFileSync(
        join(addon.root, 'package.json'),
        JSON.stringify({
          name: '@test/knowledge',
          exports: {
            './writing': exportOf('writing'),
            './inputs': exportOf('inputs'),
          },
        })
      )
      const files = ['writing.ts', 'inputs.ts'].map((n) => join(addon.root, n))
      writeFileSync(files[0], source)
      writeFileSync(
        files[1],
        "import {defineComponent} from '@pikku/core/primitive'\nexport const text=defineComponent({name:'text',schema:String})"
      )
      f.install(inspectPrimitives(addon.root, files))
      return f.inspect(app)!.world!.levels
    } finally {
      f.close()
      addon.close()
    }
  }
  const js = (n: string) => `./dist/${n}.js`
  const types = (n: string) => `./dist/${n}.d.ts`
  const found = [['writing.score']]
  assert.deepEqual(levels(js), found)
  assert.deepEqual(
    levels((n) => ({ types: types(n), import: js(n) })),
    found
  )
  assert.deepEqual(
    levels((n) => ({ types: types(n), default: js(n) })),
    found
  )
  assert.deepEqual(
    levels((n) => ({ import: { types: types(n), default: js(n) } })),
    found
  )
  assert.throws(
    () => levels((n) => ({ require: js(n) })),
    /Unknown addon system.*exactly one package export/
  )
  assert.throws(
    () => levels(js, group.replace('export const score', 'const score')),
    /#local:score \(export the system\)/
  )
})

test('a system keeps its words in the world, also through an addon', () => {
  const f = fixture()
  try {
    const described = systemHeader.replace(
      'func:read',
      "func:read,title:'Read the tone',description:'Reads how a text sounds.'"
    )
    const { systems } = f.inspect(
      described + 'wire({inputs:[text],systems:{score,report}})'
    )!.world!
    assert.equal(systems.score!.title, 'Read the tone')
    assert.equal(systems.score!.description, 'Reads how a text sounds.')
    assert.ok(!('title' in systems.report!))
    assert.throws(
      () => f.inspect(described.replace("'Read the tone'", 'read')),
      /title/
    )

    f.install(
      f.inspect(addon.replace('map:{', "map:{description:{from:'notes'},"))
    )
    assert.equal(
      f.inspect(app)!.declarations.review!.system.description,
      'Compare the two revisions'
    )
    const without = f.inspect(app.replace(/,notes:'[^']*'/, ''))!
    assert.ok(!('description' in without.declarations.review!.system))
  } finally {
    f.close()
  }
})

test('service values keep their export and owner without becoming systems', () => {
  const f = fixture()
  try {
    const definition = `
      import {definePrimitive} from '@pikku/core/primitive'
      export const defineDetector = definePrimitive({
        kind:'detector', schema:Config, subpath:'./detectors',
        register:{service:'detectors'}
      })
    `
    f.install(f.inspect(definition))
    const source = `
      import {defineDetector as declare} from '@test/knowledge/detectors'
      import {defineDetector as wrong} from '@test/knowledge'
      export const ignored = wrong({name:'iban'})
      export const bank = declare({name:'iban', detect:scan})
    `
    const meta = f.inspect(source)!
    assert.deepEqual(Object.keys(meta.declarations), [])
    assert.deepEqual(Object.keys(meta.registrations!), ['bank'])
    assert.equal(meta.registrations!.bank.file, 'src.ts')
    assert.deepEqual(meta.registrations!.bank.origin, {
      module: '@test/knowledge/detectors',
      export: 'defineDetector',
    })
    assert.equal(meta.worldSystems, undefined)
    assert.throws(
      () => f.inspect(source + "export const next = declare({name:'iban'})"),
      /Duplicate registration/
    )
    assert.throws(
      () => f.inspect(source.replace("name:'iban',", 'name:dynamic,')),
      /literal name/
    )
    assert.throws(() =>
      f.inspect(definition.replace('register:', 'map:{}, register:'))
    )
  } finally {
    f.close()
  }
})
