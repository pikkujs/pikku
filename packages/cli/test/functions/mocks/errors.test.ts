import assert from 'node:assert'
import { describe, test } from 'node:test'
import { errorsOfFunction } from '../../../src/functions/mocks/errors.js'

describe('errorsOfFunction', () => {
  test('merges declared, body, session and permission errors once per class', () => {
    const errors = errorsOfFunction({
      sessionless: false,
      permissions: [{ type: 'wire' }],
      errors: ['ForbiddenError'],
      throws: [
        { name: 'ProjectNotFound', status: 404, message: 'No such project' },
      ],
    })
    assert.deepStrictEqual(
      errors.map((e) => [e.name, e.status, e.from]),
      [
        ['ForbiddenError', 403, 'permissions'],
        ['ProjectNotFound', 404, 'body'],
        ['UnauthorizedError', 401, 'session'],
      ]
    )
  })

  test('a sessionless function with no permissions has only what it throws', () => {
    assert.deepStrictEqual(errorsOfFunction({ sessionless: true }), [])
  })
})
