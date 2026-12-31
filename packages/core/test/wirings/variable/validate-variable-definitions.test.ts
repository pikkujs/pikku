import { describe, test } from 'node:test'
import assert from 'node:assert'
import { validateAndBuildVariableDefinitionsMeta } from '../../../src/wirings/variable/validate-variable-definitions.js'

describe('validateAndBuildVariableDefinitionsMeta', () => {
  const shared = (name: string, schema?: string) => ({
    name,
    displayName: name,
    variableId: 'SHARED',
    schema,
    sourceFile: `${name}.ts`,
  })

  test('a declaration without a schema cannot hide a later conflict', () => {
    const lookup = new Map([
      ['a', { variableName: 'Text', sourceFile: 'schemas.ts' }],
      ['b', { variableName: 'Count', sourceFile: 'schemas.ts' }],
    ])
    assert.throws(
      () =>
        validateAndBuildVariableDefinitionsMeta(
          [shared('empty'), shared('one', 'a'), shared('two', 'b')],
          lookup
        ),
      /different schemas[\s\S]*one\.ts[\s\S]*two\.ts/
    )
  })

  test('unresolved schema references must have the same key', () => {
    const first = shared('first', 'key')
    assert.doesNotThrow(() =>
      validateAndBuildVariableDefinitionsMeta(
        [first, shared('two', 'key')],
        new Map()
      )
    )
    assert.throws(
      () =>
        validateAndBuildVariableDefinitionsMeta(
          [first, shared('two', 'other')],
          new Map()
        ),
      /different schemas/
    )
  })

  test('aliases for the same declaration retain the first metadata for every logical name', () => {
    const ref = { variableName: 'Shared', sourceFile: 'schemas.ts' }
    const lookup = new Map([
      ['a', ref],
      ['b', { ...ref }],
    ])
    const result = validateAndBuildVariableDefinitionsMeta(
      [
        shared('constructor', 'a'),
        shared('__proto__', 'b'),
        { ...shared('constructor', 'b'), displayName: 'later' },
      ],
      lookup
    )
    assert.deepStrictEqual(Object.keys(result), ['constructor', '__proto__'])
    assert.strictEqual(Object.getPrototypeOf(result), Object.prototype)
    assert.strictEqual(result['constructor']!.displayName, 'constructor')
    assert.strictEqual(result['__proto__']!.schema, 'b')
  })

  test('should build meta from single definition', () => {
    const definitions = [
      {
        name: 'dbUrl',
        displayName: 'Database URL',
        description: 'Connection string',
        variableId: 'DB_URL',
        sourceFile: 'a.ts',
      },
    ]
    const result = validateAndBuildVariableDefinitionsMeta(
      definitions as any,
      new Map()
    )
    assert.ok(result['dbUrl'])
    assert.strictEqual(result['dbUrl'].variableId, 'DB_URL')
  })

  test('should allow duplicate variableId with same schema', () => {
    const schemaLookup = new Map([
      ['schema1', { variableName: 'Schema', sourceFile: 'types.ts' }],
    ])
    const definitions = [
      {
        name: 'var1',
        displayName: 'Var 1',
        description: 'd',
        variableId: 'SHARED',
        schema: 'schema1',
        sourceFile: 'a.ts',
      },
      {
        name: 'var2',
        displayName: 'Var 2',
        description: 'd',
        variableId: 'SHARED',
        schema: 'schema1',
        sourceFile: 'b.ts',
      },
    ]
    const result = validateAndBuildVariableDefinitionsMeta(
      definitions as any,
      schemaLookup
    )
    assert.ok(result['var1'])
    assert.ok(result['var2'])
  })

  test('should throw when duplicate variableId has different schemas', () => {
    const schemaLookup = new Map([
      ['schema1', { variableName: 'SchemaA', sourceFile: 'types.ts' }],
      ['schema2', { variableName: 'SchemaB', sourceFile: 'types2.ts' }],
    ])
    const definitions = [
      {
        name: 'var1',
        displayName: 'Var 1',
        description: 'd',
        variableId: 'SHARED',
        schema: 'schema1',
        sourceFile: 'a.ts',
      },
      {
        name: 'var2',
        displayName: 'Var 2',
        description: 'd',
        variableId: 'SHARED',
        schema: 'schema2',
        sourceFile: 'b.ts',
      },
    ]
    assert.throws(
      () =>
        validateAndBuildVariableDefinitionsMeta(
          definitions as any,
          schemaLookup
        ),
      (err: any) => err.message.includes('different schemas')
    )
  })

  test('should handle empty definitions', () => {
    const result = validateAndBuildVariableDefinitionsMeta([], new Map())
    assert.deepStrictEqual(result, {})
  })

  test('carries optional into the meta so only the opted-out ones skip the gate', () => {
    const result = validateAndBuildVariableDefinitionsMeta(
      [
        {
          name: 'corsOrigins',
          displayName: 'Allowed Browser Origins',
          variableId: 'CORS_ORIGINS',
          optional: true,
          sourceFile: 'a.ts',
        },
        {
          name: 'consoleUrl',
          displayName: 'Console URL',
          variableId: 'CONSOLE_URL',
          sourceFile: 'a.ts',
        },
      ] as any,
      new Map()
    )
    assert.strictEqual(result['corsOrigins']!.optional, true)
    // Undeclared means required, which is what makes the gate ask by default.
    assert.strictEqual(result['consoleUrl']!.optional, undefined)
  })

  test('carries hostProvided into the meta so a console does not ask for it', () => {
    const result = validateAndBuildVariableDefinitionsMeta(
      [
        {
          name: 'oauthProxyUrl',
          displayName: 'OAuth Proxy URL',
          variableId: 'OAUTH_PROXY_URL',
          hostProvided: true,
          sourceFile: 'a.ts',
        },
        {
          name: 'consoleUrl',
          displayName: 'Console URL',
          variableId: 'CONSOLE_URL',
          sourceFile: 'a.ts',
        },
      ] as any,
      new Map()
    )
    assert.strictEqual(result['oauthProxyUrl']!.hostProvided, true)
    assert.strictEqual(result['consoleUrl']!.hostProvided, undefined)
  })
})
