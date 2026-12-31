import { test, describe } from 'node:test'
import { strict as assert } from 'node:assert'
import {
  customTypeNames,
  generateCustomTypes,
  sanitizeTypeName,
} from '../../src/utils/custom-types-generator.js'
import { TypesMap } from '../../src/types-map.js'

function makeTypesMap(
  entries: Record<string, { type: string; references: string[] }>
): TypesMap {
  const tm = new TypesMap()
  for (const [name, { type, references }] of Object.entries(entries)) {
    tm.addCustomType(name, type, references)
  }
  return tm
}

describe('generateCustomTypes — classification wrapper stripping', () => {
  test('strips Private<T> wrapper from type alias', () => {
    const tm = makeTypesMap({
      UserEmail: { type: 'Private<string>', references: ['Private'] },
    })
    const result = generateCustomTypes(tm, new Set())
    assert.match(result, /UserEmail/, 'should emit UserEmail alias')
    assert.match(
      result,
      /= string/,
      'Private<string> should be stripped to string'
    )
    assert.doesNotMatch(result, /Private/, 'Private wrapper must be removed')
  })

  test('strips Secret<T> wrapper from type alias', () => {
    const tm = makeTypesMap({
      HashedPw: { type: 'Secret<string>', references: ['Secret'] },
    })
    const result = generateCustomTypes(tm, new Set())
    assert.match(result, /HashedPw/)
    assert.match(
      result,
      /= string/,
      'Secret<string> should be stripped to string'
    )
    assert.doesNotMatch(result, /Secret/, 'Secret wrapper must be removed')
  })

  test('strips Pii<T> wrapper from type alias', () => {
    const tm = makeTypesMap({
      UserPhone: { type: 'Pii<string>', references: ['Pii'] },
    })
    const result = generateCustomTypes(tm, new Set())
    assert.match(result, /UserPhone/)
    assert.match(result, /= string/, 'Pii<string> should be stripped to string')
    assert.doesNotMatch(result, /Pii/, 'Pii wrapper must be removed')
  })

  test('strips nested classification wrappers', () => {
    const tm = makeTypesMap({
      Combo: {
        type: 'Private<Secret<string>>',
        references: ['Private', 'Secret'],
      },
    })
    const result = generateCustomTypes(tm, new Set())
    assert.match(result, /Combo/)
    assert.match(
      result,
      /= string/,
      'nested wrappers should resolve to inner type'
    )
    assert.doesNotMatch(
      result,
      /Private|Secret/,
      'all wrappers must be removed'
    )
  })

  test('does not strip non-classification type names', () => {
    const tm = makeTypesMap({
      MyType: { type: 'SomeOtherType', references: ['SomeOtherType'] },
    })
    const required = new Set<string>()
    generateCustomTypes(tm, required)
    assert.ok(
      required.has('SomeOtherType'),
      'non-classification references must remain in requiredTypes'
    )
  })

  test('classification wrapper references are not added to requiredTypes', () => {
    const tm = makeTypesMap({
      SensitiveField: { type: 'Private<string>', references: ['Private'] },
    })
    const required = new Set<string>()
    generateCustomTypes(tm, required)
    assert.ok(
      !required.has('Private'),
      'Private must not be added to requiredTypes'
    )
  })
})

describe('sanitizeTypeName — valid JS identifier', () => {
  test('replaces disallowed characters with underscores', () => {
    assert.equal(
      sanitizeTypeName('Add Beehiiv subscribers'),
      'Add_Beehiiv_subscribers'
    )
  })

  test('prefixes an underscore when the name starts with a digit', () => {
    // A name like "2. Add Beehiiv newsletter subscribers" otherwise produces
    // `2__Add_...`, an invalid JS identifier that breaks the generated
    // `import <ident> from ...` in pikku-workflow-wirings-meta.gen.ts.
    const id = sanitizeTypeName('2. Add Beehiiv newsletter subscribers')
    assert.equal(id, '_2__Add_Beehiiv_newsletter_subscribers')
    assert.match(id, /^[A-Za-z_$]/, 'must start with a valid identifier char')
  })

  test('leaves an already-valid identifier unchanged', () => {
    assert.equal(sanitizeTypeName('UserEmail'), 'UserEmail')
  })
})

describe('generateCustomTypes — import paths', () => {
  const withSourceType = () => {
    const tm = makeTypesMap({
      CreateOrderInput: {
        type: '{ address: ShippingAddress }',
        references: ['ShippingAddress'],
      },
    })
    tm.addType('ShippingAddress', '/proj/src/checkout.types.ts')
    return tm
  }

  test('imports by absolute path when no resolver is given', () => {
    const result = generateCustomTypes(withSourceType(), new Set())
    assert.match(
      result,
      /import type \{ ShippingAddress \} from '\/proj\/src\/checkout\.types\.ts'/
    )
  })

  test('imports through resolveImportPath when one is given', () => {
    const result = generateCustomTypes(withSourceType(), new Set(), {
      resolveImportPath: (path) =>
        path.replace('/proj/', '../').replace(/\.ts$/, '.js'),
    })
    assert.match(
      result,
      /import type \{ ShippingAddress \} from '\.\.\/src\/checkout\.types\.js'/
    )
    assert.doesNotMatch(result, /from '\//)
  })
})

describe('customTypeNames', () => {
  test('lists exactly the names generateCustomTypes declares', () => {
    const tm = makeTypesMap({
      Zed: { type: '{ z: string }', references: [] },
      Alpha: { type: '{ a: string }', references: [] },
      'Add subscriber': { type: '{ email: string }', references: [] },
      SelfNamed: { type: 'SelfNamed', references: [] },
      Indexed: { type: "Foo[Name]['input']", references: [] },
    })
    const declared = Array.from(
      generateCustomTypes(tm, new Set()).matchAll(/^export type (\w+) =/gm),
      ([, name]) => name
    )
    assert.deepEqual(customTypeNames(tm), declared)
    assert.deepEqual(declared, ['Add_subscriber', 'Alpha', 'Zed'])
  })
})

describe('generateCustomTypes — a type called Name, In, Out or Key in brackets', () => {
  test('an undeclared placeholder generic is skipped', () => {
    const tm = makeTypesMap({
      Indexed: { type: "Foo[Name]['input']", references: [] },
    })
    assert.doesNotMatch(generateCustomTypes(tm, new Set()), /Indexed/)
  })

  test('a declared type of that name is not a placeholder', () => {
    const tm = new TypesMap()
    tm.addType('Out', '/src/main.ts')
    tm.addCustomType('FOutput', 'Out[]', ['Out'])
    assert.match(
      generateCustomTypes(tm, new Set()),
      /export type FOutput = Out\[\]/
    )
    assert.deepEqual(customTypeNames(tm), ['FOutput'])
  })
})

describe('generateCustomTypes — JSONValue', () => {
  const coreImport = "import type { JSONValue } from '@pikku/core/utils'"

  test('is imported when a contract names it and the project does not', () => {
    const tm = makeTypesMap({
      BankInput: { type: 'Record<string, JSONValue>', references: [] },
    })
    assert.ok(generateCustomTypes(tm, new Set()).startsWith(coreImport))
  })

  test('is left to the project when the project has its own', () => {
    const tm = new TypesMap()
    tm.addType('JSONValue', '/src/json.ts')
    tm.addCustomType('BankInput', 'Record<string, JSONValue>', [])
    const out = generateCustomTypes(tm, new Set())
    assert.ok(!out.includes(coreImport))
    assert.match(out, /import type \{ JSONValue \} from '\/src\/json\.ts'/)
  })
})

describe('generateCustomTypes — a large type', () => {
  test('looks each name up once, however often it is used', () => {
    const tm = new TypesMap()
    tm.addType('Card', '/src/card.ts')
    const getTypeMeta = tm.getTypeMeta.bind(tm)
    let lookups = 0
    tm.getTypeMeta = (name) => {
      if (name === 'Card') lookups++
      return getTypeMeta(name)
    }
    tm.addCustomType('Board', Array(500).fill('Card').join(' | '), [])
    const required = new Set<string>()
    generateCustomTypes(tm, required)
    assert.ok(required.has('Card'))
    // Once for the type's text, once for the import line.
    assert.equal(lookups, 2)
  })
})
