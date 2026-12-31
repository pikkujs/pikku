import test from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'kysely'
import postgres from 'postgres'
import { ConsoleLogger, LocalVariablesService } from '@pikku/core/services'
import { PikkuKysely } from '../src/pikku-kysely.js'

test('stop and close end an unused owned pool once', async () => {
  const db = new PikkuKysely(new ConsoleLogger(), {})
  const end = db.sql.end.bind(db.sql)
  let calls = 0
  db.sql.end = async () => {
    calls++
    await end()
  }
  await Promise.all([db.close(), db.stop()])
  assert.equal(calls, 1)
})

const url = new LocalVariablesService().get<string>('DATABASE_URL')
if (url) {
  test('destroying an initialized dialect keeps a borrowed pool usable', async () => {
    const pool = postgres(url)
    try {
      const db = new PikkuKysely(new ConsoleLogger(), pool)
      await sql`select 1`.execute(db.kysely)
      await db.close()
      const [row] = await pool`select 1 as alive`
      assert.equal(row?.alive, 1)
    } finally {
      await pool.end()
    }
  })
}
