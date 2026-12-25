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
