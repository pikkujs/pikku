import { describe, test } from 'node:test'
import * as assert from 'node:assert'
import {
  flattenScopeDefinitions,
  liveScopeIds,
  requiresLiveScope,
  validateAndBuildScopeDefinitionsMeta,
} from '../../../src/wirings/scope/validate-scope-definitions.js'
import type { ScopeDefinitions } from '../../../src/wirings/scope/scope.types.js'

describe('flattenScopeDefinitions', () => {
  test('a flat scope yields itself', () => {
    const definitions: ScopeDefinitions = [
      { name: 'admin', description: 'Administration' },
    ]

    assert.deepEqual(flattenScopeDefinitions(definitions), [
      { id: 'admin', description: 'Administration' },
    ])
  })

  test('nested scopes yield every intermediate level', () => {
    const definitions: ScopeDefinitions = [
      {
        name: 'admin',
        scopes: {
          invoices: {
            description: 'Invoice management',
            scopes: { create: { description: 'Create invoices' } },
          },
        },
      },
    ]

    assert.deepEqual(flattenScopeDefinitions(definitions), [
      { id: 'admin', description: undefined },
      { id: 'admin:invoices', description: 'Invoice management' },
      { id: 'admin:invoices:create', description: 'Create invoices' },
    ])
  })

  test('siblings are flattened depth-first', () => {
    const definitions: ScopeDefinitions = [
      {
        name: 'billing',
        scopes: { read: {}, write: {} },
      },
    ]

    assert.deepEqual(
      flattenScopeDefinitions(definitions).map((s) => s.id),
      ['billing', 'billing:read', 'billing:write']
    )
  })

  test('several definitions are flattened together', () => {
    const definitions: ScopeDefinitions = [
      { name: 'admin', scopes: { users: {} } },
      { name: 'billing' },
    ]

    assert.deepEqual(
      flattenScopeDefinitions(definitions).map((s) => s.id),
      ['admin', 'admin:users', 'billing']
    )
  })

  // knowledge: decisions/internals/scope-roots-may-be-co-declared-by-an-addon-and-its-host-app.md
  test('a root declared twice is flattened once', () => {
    const tree = { users: { scopes: { ban: {} } } }
    const definitions: ScopeDefinitions = [
      { name: 'admin', description: 'Administration', scopes: tree },
      { name: 'admin', description: 'Administration', scopes: tree },
    ]

    assert.deepEqual(
      flattenScopeDefinitions(definitions).map((s) => s.id),
      ['admin', 'admin:users', 'admin:users:ban']
    )
  })

  test('the first description of a repeated scope wins', () => {
    assert.deepEqual(
      flattenScopeDefinitions([
        { name: 'admin', description: 'Administration' },
        { name: 'admin', description: 'Something else' },
      ]),
      [{ id: 'admin', description: 'Administration' }]
    )
  })
})

describe('validateAndBuildScopeDefinitionsMeta', () => {
  test('keys definitions by name', () => {
    const meta = validateAndBuildScopeDefinitionsMeta([
      { name: 'admin', description: 'Administration' },
    ])

    assert.equal(meta.admin!.name, 'admin')
    assert.equal(meta.admin!.description, 'Administration')
  })

  test('an ordinary segment is independent of Object prototype member names', () => {
    const meta = validateAndBuildScopeDefinitionsMeta([
      { name: 'constructor' },
      { name: 'toString' },
    ])
    assert.deepEqual(Object.keys(meta), ['constructor', 'toString'])
    assert.equal(meta['constructor']!.name, 'constructor')
  })

  test('an identical duplicate is tolerated', () => {
    const meta = validateAndBuildScopeDefinitionsMeta([
      { name: 'admin', scopes: { users: {} } },
      { name: 'admin', scopes: { users: {} } },
    ])

    assert.equal(Object.keys(meta).length, 1)
  })

  test('repeated roots agree when both are live or neither is live', () => {
    const meta = validateAndBuildScopeDefinitionsMeta([
      { name: 'admin', live: true },
      { name: 'admin', live: true },
      { name: 'reports' },
      { name: 'reports', live: false },
      { name: 'billing', live: false },
      { name: 'billing' },
    ])
    assert.deepEqual([...liveScopeIds(Object.values(meta))], ['admin'])
  })

  test('disagreeing on a live root names both declarations in either order', () => {
    const live = { name: 'admin', live: true, sourceFile: 'live.ts' }
    const snapshot = { name: 'admin', sourceFile: 'snapshot.ts' }
    for (const definitions of [
      [live, snapshot],
      [snapshot, live],
      [live, { ...snapshot, live: false }],
    ]) {
      assert.throws(
        () => validateAndBuildScopeDefinitionsMeta(definitions),
        (err: Error) => {
          assert.match(err.message, /admin.*live/)
          assert.match(err.message, /live\.ts/)
          assert.match(err.message, /snapshot\.ts/)
          return true
        }
      )
    }
  })

  test('keeps where each tree came from', () => {
    const meta = validateAndBuildScopeDefinitionsMeta([
      { name: 'reports', origin: { kind: 'app' } },
      {
        name: 'admin',
        origin: { kind: 'addon', package: '@pikku/addon-admin' },
      },
    ])

    assert.deepEqual(meta['reports']!.origin, { kind: 'app' })
    assert.deepEqual(meta['admin']!.origin, {
      kind: 'addon',
      package: '@pikku/addon-admin',
    })
  })

  test('a conflicting duplicate throws and names both files', () => {
    assert.throws(
      () =>
        validateAndBuildScopeDefinitionsMeta([
          { name: 'admin', scopes: { users: {} }, sourceFile: 'a.ts' },
          { name: 'admin', scopes: { invoices: {} }, sourceFile: 'b.ts' },
        ]),
      (err: Error) => {
        assert.match(err.message, /admin/)
        assert.match(err.message, /a\.ts/)
        assert.match(err.message, /b\.ts/)
        return true
      }
    )
  })

  test('rejects a name containing the separator', () => {
    assert.throws(
      () => validateAndBuildScopeDefinitionsMeta([{ name: 'admin:users' }]),
      /separator/i
    )
  })

  test('rejects a nested key containing the separator', () => {
    assert.throws(
      () =>
        validateAndBuildScopeDefinitionsMeta([
          { name: 'admin', scopes: { 'a:b': {} } },
        ]),
      /separator/i
    )
  })

  test('rejects a wildcard as a declared name', () => {
    assert.throws(
      () => validateAndBuildScopeDefinitionsMeta([{ name: '*' }]),
      /wildcard/i
    )
  })

  test('rejects a wildcard nested inside a scope', () => {
    assert.throws(
      () =>
        validateAndBuildScopeDefinitionsMeta([
          { name: 'admin', scopes: { '*': {} } },
        ]),
      /wildcard/i
    )
  })
})

describe('live scopes', () => {
  const definitions: ScopeDefinitions = [
    {
      name: 'admin',
      scopes: {
        users: {
          live: true,
          scopes: { ban: {}, view: { live: false } },
        },
        audit: {},
      },
    },
    { name: 'billing', live: true, scopes: { read: {} } },
    { name: 'plain' },
  ]

  test('a live node makes itself and its descendants live', () => {
    assert.deepEqual([...liveScopeIds(definitions)].sort(), [
      'admin:users',
      'admin:users:ban',
      'billing',
      'billing:read',
    ])
  })

  test('a requirement is live when its scope is, and a wildcard counts as its node', () => {
    const live = liveScopeIds(definitions)
    assert.equal(requiresLiveScope(['plain', 'admin:users:*'], live), true)
    assert.equal(requiresLiveScope(['admin', 'admin:audit'], live), false)
    assert.equal(requiresLiveScope(undefined, live), false)
  })

  test('live survives into the built meta', () => {
    assert.equal(
      validateAndBuildScopeDefinitionsMeta(definitions).billing?.live,
      true
    )
  })
})
