import { describe, test } from 'node:test'
import assert from 'node:assert'
import { validateAndBuildSecretDefinitionsMeta } from '../../../src/wirings/secret/validate-secret-definitions.js'

describe('validateAndBuildSecretDefinitionsMeta', () => {
  test('should build meta from single definition', () => {
    const definitions = [
      {
        name: 'stripe',
        displayName: 'Stripe',
        description: 'API key',
        secretId: 'STRIPE_KEY',
        sourceFile: 'a.ts',
      },
    ]
    const result = validateAndBuildSecretDefinitionsMeta(
      definitions as any,
      new Map()
    )
    assert.ok(result['stripe'])
    assert.strictEqual(result['stripe'].secretId, 'STRIPE_KEY')
    assert.strictEqual(result['stripe'].displayName, 'Stripe')
  })

  test('carries allowedHosts into the meta so the egress binding is enforced', () => {
    const definitions = [
      {
        name: 'notion',
        displayName: 'Notion',
        secretId: 'NOTION_KEY',
        allowedHosts: ['api.notion.com', '*.notion.com'],
        sourceFile: 'a.ts',
      },
    ]
    const result = validateAndBuildSecretDefinitionsMeta(
      definitions as any,
      new Map()
    )
    // assertSecretAllowedForHost reads allowedHosts off this meta; if it is
    // dropped here the host binding silently permits every host.
    assert.deepStrictEqual(result['notion']!.allowedHosts, [
      'api.notion.com',
      '*.notion.com',
    ])
  })

  test('should allow duplicate secretId with same schema', () => {
    const schemaLookup = new Map([
      ['schema1', { variableName: 'Schema', sourceFile: 'types.ts' }],
    ])
    const definitions = [
      {
        name: 'cred1',
        displayName: 'Cred 1',
        description: 'd',
        secretId: 'SHARED',
        schema: 'schema1',
        sourceFile: 'a.ts',
      },
      {
        name: 'cred2',
        displayName: 'Cred 2',
        description: 'd',
        secretId: 'SHARED',
        schema: 'schema1',
        sourceFile: 'b.ts',
      },
    ]
    const result = validateAndBuildSecretDefinitionsMeta(
      definitions as any,
      schemaLookup
    )
    assert.ok(result['cred1'])
    assert.ok(result['cred2'])
  })

  test('should throw when duplicate secretId has different schemas', () => {
    const schemaLookup = new Map([
      ['schema1', { variableName: 'SchemaA', sourceFile: 'types.ts' }],
      ['schema2', { variableName: 'SchemaB', sourceFile: 'types2.ts' }],
    ])
    const definitions = [
      {
        name: 'cred1',
        displayName: 'Cred 1',
        description: 'd',
        secretId: 'SHARED',
        schema: 'schema1',
        sourceFile: 'a.ts',
      },
      {
        name: 'cred2',
        displayName: 'Cred 2',
        description: 'd',
        secretId: 'SHARED',
        schema: 'schema2',
        sourceFile: 'b.ts',
      },
    ]
    assert.throws(
      () =>
        validateAndBuildSecretDefinitionsMeta(definitions as any, schemaLookup),
      (err: any) => err.message.includes('different schemas')
    )
  })

  test('should throw when duplicate secretId has different oauth2 configs', () => {
    const definitions = [
      {
        name: 'cred1',
        displayName: 'C1',
        description: 'd',
        secretId: 'OAUTH',
        oauth2: { provider: 'google' },
        sourceFile: 'a.ts',
      },
      {
        name: 'cred2',
        displayName: 'C2',
        description: 'd',
        secretId: 'OAUTH',
        oauth2: { provider: 'github' },
        sourceFile: 'b.ts',
      },
    ]
    assert.throws(
      () =>
        validateAndBuildSecretDefinitionsMeta(definitions as any, new Map()),
      (err: any) => err.message.includes('different configurations')
    )
  })

  test('should carry allowedHosts into the meta', () => {
    const definitions = [
      {
        name: 'example-api',
        displayName: 'Example API',
        secretId: 'EXAMPLE_API_CREDENTIALS',
        allowedHosts: ['api.example.com', '*.example.com'],
        sourceFile: 'a.ts',
      },
    ]
    const result = validateAndBuildSecretDefinitionsMeta(
      definitions as any,
      new Map()
    )
    assert.deepStrictEqual(result['example-api']!.allowedHosts, [
      'api.example.com',
      '*.example.com',
    ])
  })

  test('should carry allowedHosts into the meta for a shared secretId', () => {
    const definitions = [
      {
        name: 'cred1',
        displayName: 'Cred 1',
        secretId: 'SHARED',
        allowedHosts: ['first.example.com'],
        sourceFile: 'a.ts',
      },
      {
        name: 'cred2',
        displayName: 'Cred 2',
        secretId: 'SHARED',
        allowedHosts: ['second.example.com'],
        sourceFile: 'b.ts',
      },
    ]
    const result = validateAndBuildSecretDefinitionsMeta(
      definitions as any,
      new Map()
    )
    assert.deepStrictEqual(result['cred1']!.allowedHosts, ['first.example.com'])
    assert.deepStrictEqual(result['cred2']!.allowedHosts, [
      'second.example.com',
    ])
  })

  test('should handle empty definitions', () => {
    const result = validateAndBuildSecretDefinitionsMeta([], new Map())
    assert.deepStrictEqual(result, {})
  })

  test('should not duplicate names in meta', () => {
    const definitions = [
      {
        name: 'same',
        displayName: 'Same',
        description: 'd',
        secretId: 'KEY1',
        sourceFile: 'a.ts',
      },
      {
        name: 'same',
        displayName: 'Same',
        description: 'd',
        secretId: 'KEY2',
        sourceFile: 'b.ts',
      },
    ]
    const result = validateAndBuildSecretDefinitionsMeta(
      definitions as any,
      new Map()
    )
    assert.ok(result['same'])
    assert.strictEqual(result['same'].secretId, 'KEY1')
  })

  test('carries optional into the meta so the deploy gate can stop blocking on it', () => {
    const result = validateAndBuildSecretDefinitionsMeta(
      [
        {
          name: 'sampleApi',
          displayName: 'Sample API Secret',
          secretId: 'SAMPLE_API_SECRET',
          optional: true,
          sourceFile: 'a.ts',
        },
        {
          name: 'stripe',
          displayName: 'Stripe',
          secretId: 'STRIPE_KEY',
          sourceFile: 'a.ts',
        },
      ] as any,
      new Map()
    )
    assert.strictEqual(result['sampleApi']!.optional, true)
    assert.strictEqual(result['stripe']!.optional, undefined)
  })
  test('carries hostProvided into the meta so a console does not ask for it', () => {
    const result = validateAndBuildSecretDefinitionsMeta(
      [
        {
          name: 'proxy',
          displayName: 'Proxy',
          secretId: 'PROXY',
          hostProvided: true,
          sourceFile: 'a.ts',
        },
        {
          name: 'stripe',
          displayName: 'Stripe',
          secretId: 'STRIPE_KEY',
          sourceFile: 'a.ts',
        },
      ] as any,
      new Map()
    )
    assert.strictEqual(result['proxy']!.hostProvided, true)
    assert.strictEqual(result['stripe']!.hostProvided, undefined)
  })

  test('carries generate into the meta so the deployment can create the value', () => {
    const result = validateAndBuildSecretDefinitionsMeta(
      [
        {
          name: 'visitorKey',
          displayName: 'Visitor key',
          secretId: 'VISITOR_KEY',
          rotationPeriod: '30day',
          generate: { size: 32 },
          sourceFile: 'a.ts',
        },
      ] as any,
      new Map()
    )
    assert.deepStrictEqual(result['visitorKey'].generate, { size: 32 })
  })

  test('a generated secret must declare a rotationPeriod', () => {
    assert.throws(
      () =>
        validateAndBuildSecretDefinitionsMeta(
          [
            {
              name: 'visitorKey',
              displayName: 'Visitor key',
              secretId: 'VISITOR_KEY',
              generate: { size: 32 },
              sourceFile: 'a.ts',
            },
          ] as any,
          new Map()
        ),
      /VISITOR_KEY.*rotationPeriod/s
    )
  })

  test("rotationPeriod 'never' is the explicit way to generate once", () => {
    const result = validateAndBuildSecretDefinitionsMeta(
      [
        {
          name: 'visitorKey',
          displayName: 'Visitor key',
          secretId: 'VISITOR_KEY',
          rotationPeriod: 'never',
          generate: { size: 32 },
          sourceFile: 'a.ts',
        },
      ] as any,
      new Map()
    )
    assert.strictEqual(result['visitorKey'].rotationPeriod, 'never')
  })
})
