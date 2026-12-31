import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cliIsBuilt,
  CollectionTestApp,
  type Caller,
  type Engine,
} from '../../../../test-fixtures/collections/app-harness.js'

const GRANTS = { super: ['collections'] }
const as = (user: keyof typeof GRANTS): Caller => ({ user })

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

for (const engine of ['sqlite', 'postgres'] as Engine[]) {
  describe(
    `the created and updated dates of every collection on ${engine}`,
    { skip: !cliIsBuilt() },
    () => {
      let app: CollectionTestApp

      before(async () => {
        app = await CollectionTestApp.create(engine)
        await app.build()
        await app.grant(GRANTS)
        await app.start()
      })
      after(async () => {
        await app?.remove()
      })

      const ok = async (name: string, data: object) => {
        const answer = await app.rpc(name, data, as('super'))
        assert.equal(answer.status, 200, `${name}: ${answer.text}`)
        return answer.body
      }
      const refused = async (name: string, data: object) => {
        const answer = await app.rpc(name, data, as('super'))
        assert.equal(answer.status, 422, `${name}: ${answer.text}`)
      }
      const describe_ = async (name: string) =>
        (await ok('describeCollections', {})).collections.find(
          (c: any) => c.name === name
        )

      test('a table that had none gets both columns, and rows that already existed have them', async () => {
        const { rows } = await ok('listCollectionTherapist', {})
        const ada = rows.find((r: any) => r.id === 't-ada')
        assert.match(ada.createdAt, ISO)
        assert.match(ada.updatedAt, ISO)
      })

      test('create sets both to the same time, and no caller writes either', async () => {
        const { row } = await ok('createCollectionTherapist', {
          values: { name: 'Cy' },
        })
        assert.match(row.createdAt, ISO)
        assert.equal(row.createdAt, row.updatedAt)
        const given = '2001-01-01T00:00:00.000Z'
        for (const bad of [{ createdAt: given }, { updatedAt: given }]) {
          await refused('createCollectionTherapist', {
            values: { name: 'Di', ...bad },
          })
          await refused('updateCollectionTherapist', {
            id: row.id,
            patch: bad,
          })
        }
        const again = await ok('getCollectionTherapist', { id: row.id })
        assert.deepEqual(again.row, row)
      })

      test('an update bumps the updated date and leaves the created one', async () => {
        const { row } = await ok('createCollectionTherapist', {
          values: { name: 'Ed' },
        })
        await pause(25)
        const { row: changed } = await ok('updateCollectionTherapist', {
          id: row.id,
          patch: { name: 'Edd' },
        })
        assert.equal(changed.createdAt, row.createdAt)
        assert.ok(changed.updatedAt > row.updatedAt, 'updatedAt moved forward')
        assert.match(changed.updatedAt, ISO)
      })

      test('the list sorts and filters by them without the declaration naming them', async () => {
        const newest = await ok('listCollectionTherapist', {
          sort: [{ column: 'createdAt', direction: 'desc' }],
        })
        const created = newest.rows.map((r: any) => r.createdAt)
        assert.deepEqual(created, [...created].sort().reverse())
        const cut = newest.rows[0].createdAt
        const after = await ok('listCollectionTherapist', {
          filter: { createdAt: { gte: cut } },
        })
        assert.ok(after.rows.length >= 1)
        assert.ok(after.rows.every((r: any) => r.createdAt >= cut))
        const none = await ok('listCollectionTherapist', {
          filter: { updatedAt: { lt: '2000-01-01T00:00:00Z' } },
        })
        assert.deepEqual(none.rows, [])
      })

      test('a column the table declares is reused, not added a second time', async () => {
        // courseApplication declares createdAt; offering declares updatedAt as text.
        const application = await describe_('courseApplication')
        const names = application.fields.map((f: any) => f.name)
        assert.equal(names.filter((n: string) => n === 'createdAt').length, 1)
        const seeded = (
          await ok('getCollectionCourseApplication', { id: 'a-1' })
        ).row
        assert.equal(seeded.createdAt, '2026-02-01T09:00:00.000Z')
        assert.match(seeded.updatedAt, ISO)

        const offering = await describe_('offering')
        const dates = offering.fields.filter((f: any) => f.system)
        assert.deepEqual(dates.map((f: any) => [f.name, f.label]).sort(), [
          ['createdAt', 'Created date'],
          ['updatedAt', 'Updated date'],
        ])
        assert.equal(
          offering.fields.filter((f: any) => f.name === 'updatedAt').length,
          1
        )
      })

      test('describe offers them as read-only system fields, sortable and filterable', async () => {
        const therapist = await describe_('therapist')
        assert.deepEqual(therapist.timestamps, {
          createdAt: 'createdAt',
          updatedAt: 'updatedAt',
        })
        for (const [name, label] of [
          ['createdAt', 'Created date'],
          ['updatedAt', 'Updated date'],
        ]) {
          const field = therapist.fields.find((f: any) => f.name === name)
          assert.equal(field.label, label)
          assert.equal(field.system, name)
          assert.equal(field.input, 'datetime')
          assert.equal(field.editable, false)
          assert.equal(field.required, false)
          assert.ok(therapist.list.sort.includes(name))
          assert.ok(therapist.list.filter.includes(name))
        }
        assert.ok(!therapist.list.columns.includes('createdAt'))
        assert.equal(
          therapist.fields.find((f: any) => f.name === 'name').system,
          undefined
        )
      })

      test('the version an edit compares is the updated date', async () => {
        const { row } = await ok('createCollectionTherapist', {
          values: { name: 'Flo' },
        })
        await ok('updateCollectionTherapist', {
          id: row.id,
          patch: { name: 'Floy' },
          expectedUpdatedAt: row.updatedAt,
        })
        const stale = await app.rpc(
          'updateCollectionTherapist',
          {
            id: row.id,
            patch: { name: 'Flor' },
            expectedUpdatedAt: row.updatedAt,
          },
          as('super')
        )
        assert.equal(stale.status, 409, stale.text)
      })
    }
  )
}
