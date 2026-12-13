import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ADMIN_SCOPE_TREE } from '../src/auth-scopes.js'

/**
 * `@pikku/addon-admin` declares the same `admin` tree with `defineScope`, and a
 * host that declares `admin` itself makes the inspectors skip the addon's root,
 * so any scope only the addon declares cannot be granted. The two must match.
 */
describe('ADMIN_SCOPE_TREE', () => {
  test('is identical to the tree @pikku/addon-admin declares', () => {
    const source = readFileSync(
      new URL('../../../addon/pikku-admin/src/scopes.ts', import.meta.url),
      'utf8'
    )
    const body = source.slice(source.indexOf('defineScope('))
    let declared: unknown
    new Function('defineScope', body)((tree: unknown) => {
      declared = tree
    })
    assert.deepEqual(declared, ADMIN_SCOPE_TREE)
  })
})
