import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { aboutDatabase } from '../../../src/functions/commands/db-update.js'

describe('aboutDatabase', () => {
  test('names the database, and never sends anyone to a migration file', () => {
    assert.equal(
      aboutDatabase(
        'a.b differs from the migrations: x. Change db/tables.ts to match, or a person writes that migration in db/sqlite.'
      ),
      'a.b differs from the database: x. Change db/tables.ts to match, or run the SQL for it on the database yourself.'
    )
    assert.equal(
      aboutDatabase('declared, but no migration creates it. Add it.'),
      'declared, but the database does not have it. Add it.'
    )
  })
})
