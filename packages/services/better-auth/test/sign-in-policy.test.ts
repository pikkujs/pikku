import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import {
  mustUseTwoFactor,
  parseSignInPolicy,
  validateSignInPolicy,
} from '../src/sign-in-policy.js'

describe('parseSignInPolicy', () => {
  test('nothing stored means nothing required', () => {
    assert.deepEqual(parseSignInPolicy(undefined).twoFactor, {
      required: 'none',
    })
    assert.deepEqual(parseSignInPolicy('').twoFactor, { required: 'none' })
  })

  test('reads a JSON string and an object alike', () => {
    const stored = { twoFactor: { required: { roles: ['partner'] } } }
    assert.deepEqual(parseSignInPolicy(JSON.stringify(stored)), stored)
    assert.deepEqual(parseSignInPolicy(stored), stored)
  })

  test('corrupt values fall back instead of throwing', () => {
    assert.deepEqual(parseSignInPolicy('{nope').twoFactor, { required: 'none' })
    assert.deepEqual(
      parseSignInPolicy({ twoFactor: { required: 7 } }).twoFactor,
      {
        required: 'none',
      }
    )
  })
})

describe('validateSignInPolicy', () => {
  test('refuses a bad requirement', () => {
    assert.throws(() =>
      validateSignInPolicy({ twoFactor: { required: 'some' } })
    )
    assert.throws(() =>
      validateSignInPolicy({ twoFactor: { required: { roles: [1] } } })
    )
    assert.throws(() => validateSignInPolicy('x'))
  })

  test('dedupes roles', () => {
    assert.deepEqual(
      validateSignInPolicy({
        twoFactor: { required: { roles: ['a', 'a', 'b'] } },
      }),
      { twoFactor: { required: { roles: ['a', 'b'] } } }
    )
  })
})

describe('mustUseTwoFactor', () => {
  test('none, everyone and by role', () => {
    assert.equal(
      mustUseTwoFactor({ twoFactor: { required: 'none' } }, ['x']),
      false
    )
    assert.equal(
      mustUseTwoFactor({ twoFactor: { required: 'everyone' } }, []),
      true
    )
    const byRole = {
      twoFactor: { required: { roles: ['partner', 'bookkeeper'] } },
    }
    assert.equal(mustUseTwoFactor(byRole, ['bookkeeper']), true)
    assert.equal(mustUseTwoFactor(byRole, ['designer']), false)
    assert.equal(mustUseTwoFactor(byRole, []), false)
  })
})
