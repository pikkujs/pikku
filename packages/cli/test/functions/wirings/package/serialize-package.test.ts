import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { serializePackageFactories } from '../../../../src/functions/wirings/package/serialize-package.js'

const without = (secrets: string[], variables: string[], credentials = {}) =>
  serializePackageFactories(
    '/app/.pikku/package.gen.ts',
    '@acme/addon',
    undefined,
    undefined,
    undefined,
    {},
    credentials,
    undefined,
    secrets,
    variables
  )

describe('an addon without a service factory', () => {
  test('still says what it declares, so that its functions may read it', () => {
    assert.match(
      without(['ACME_KEY'], []) ?? '',
      /'declaredSecrets', \["ACME_KEY"\]/
    )
    assert.match(
      without([], ['REGION']) ?? '',
      /'declaredVariables', \["REGION"\]/
    )
    const acme = { name: 'acme', displayName: 'Acme', type: 'wire' }
    assert.match(without([], [], { acme }) ?? '', /'credentialsMeta', \{"acme"/)
  })

  test('has nothing to say when it declares nothing', () => {
    assert.equal(without([], []), null)
  })
})
