import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cliIsBuilt,
  CollectionTestApp,
  type Caller,
  type Engine,
} from '../../../../test-fixtures/collections/app-harness.js'

const GRANTS = {
  nobody: [],
  admin: ['admin'],
  super: ['collections'],
  reader: ['collections:offering:read'],
  // Each write without the read every write also needs.
  blindWriter: [
    'collections:offering:create',
    'collections:offering:edit',
    'collections:offering:delete',
  ],
  creator: ['collections:offering:read', 'collections:offering:create'],
  editor: ['collections:offering:read', 'collections:offering:edit'],
  deleter: ['collections:offering:read', 'collections:offering:delete'],
  offerings: ['collections:offering'],
  therapists: ['collections:therapist'],
  clerk: ['collections:courseApplication'],
  outsider: ['collections'],
}
const as = (user: keyof typeof GRANTS): Caller => ({ user })

for (const engine of ['sqlite', 'postgres'] as Engine[]) {
  describe(
    `generated collection writes on ${engine}`,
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

      const ok = async (name: string, data: object, caller = as('super')) => {
        const answer = await app.rpc(name, data, caller)
        assert.equal(answer.status, 200, `${name}: ${answer.text}`)
        return answer.body
      }
      const refusedWith = async (
        status: number,
        name: string,
        data: object,
        what = name,
        caller = as('super')
      ) => {
        const answer = await app.rpc(name, data, caller)
        assert.equal(answer.status, status, `${what}: ${answer.text}`)
        // A refusal never repeats what the database said.
        assert.doesNotMatch(
          answer.text,
          /constraint|SQLITE|insert into|SENTINEL/i,
          what
        )
        return answer
      }

      let slugs = 0
      const values = (extra: object = {}) => ({
        slug: `new-${++slugs}`,
        title: 'New offering',
        ...extra,
      })
      const create = async (extra: object = {}) =>
        (await ok('createCollectionOffering', { values: values(extra) })).row
      const get = async (id: string) =>
        (await ok('getCollectionOffering', { id })).row
      const everyOffering = async () =>
        (await ok('listCollectionOffering', { limit: 100 })).rows

      test('each write needs read and its own grant on the collection', async () => {
        // 404 is a caller who was let in and named a record that is not there.
        const attempt = async (caller: Caller) => [
          (
            await app.rpc(
              'createCollectionOffering',
              { values: values() },
              caller
            )
          ).status,
          (
            await app.rpc(
              'updateCollectionOffering',
              { id: 'none', patch: { title: 'x' } },
              caller
            )
          ).status,
          (await app.rpc('deleteCollectionOffering', { id: 'none' }, caller))
            .status,
        ]
        const expected: [keyof typeof GRANTS, number[]][] = [
          ['nobody', [403, 403, 403]],
          ['admin', [403, 403, 403]],
          ['reader', [403, 403, 403]],
          ['blindWriter', [403, 403, 403]],
          ['therapists', [403, 403, 403]],
          ['creator', [200, 403, 403]],
          ['editor', [403, 404, 403]],
          ['deleter', [403, 403, 404]],
          ['offerings', [200, 404, 404]],
          ['super', [200, 404, 404]],
        ]
        const before = (await everyOffering()).length
        for (const [user, statuses] of expected) {
          assert.deepEqual(await attempt(as(user)), statuses, user)
        }
        assert.deepEqual(await attempt({}), [401, 401, 401])
        assert.equal(
          (await everyOffering()).length,
          before + expected.filter(([, [made]]) => made === 200).length
        )
      })

      test("a write also needs the app's read check", async () => {
        const data = { id: 'a-1', patch: { status: 'accepted' } }
        await refusedWith(
          403,
          'updateCollectionCourseApplication',
          data,
          'outsider',
          as('outsider')
        )
        await ok('updateCollectionCourseApplication', data, as('clerk'))
      })

      test('a revoked write grant counts at once, whatever a session cache holds', async () => {
        const cached = { user: 'nobody', cached: ['collections'] }
        // The cache really is replayed: a read scope is taken from the session.
        await ok('listCollectionOffering', {}, cached)
        const calls: [string, object][] = [
          ['createCollectionOffering', { values: values() }],
          [
            'updateCollectionOffering',
            { id: 'o-1', patch: { title: 'Revoked' } },
          ],
          ['deleteCollectionOffering', { id: 'o-5' }],
        ]
        for (const [name, data] of calls) {
          await refusedWith(403, name, data, name, cached)
        }
        assert.equal((await get('o-1')).title, 'Breath work')
        await get('o-5')
      })

      test('creates with a server key, the defaults and a version', async () => {
        const row = await create({
          status: 'published',
          body: '**bold**\n\n<b>kept as written</b>  \n',
          priceMinor: 1500,
          featured: true,
          position: 7,
          therapistId: 't-ada',
          startsAt: '2026-06-01T14:00:00+02:00',
          salesUrl: 'https://example.com/buy',
        })
        assert.match(row.id, /^[0-9a-f-]{36}$/)
        assert.equal(row.currency, 'EUR')
        assert.equal(row.internalCode, 'none')
        assert.equal(row.body, '**bold**\n\n<b>kept as written</b>  \n')
        assert.equal(row.featured, true)
        assert.equal(row.startsAt, '2026-06-01T12:00:00.000Z')
        assert.match(row.updatedAt, /^\d{4}-\d{2}-\d{2}T/)
        assert.deepEqual(await get(row.id), row)

        const bare = await create()
        assert.deepEqual(
          [bare.status, bare.featured, bare.priceMinor, bare.position],
          ['draft', false, 0, null]
        )
      })

      test('a time that names no zone is UTC, and survives a round trip', async () => {
        const row = await create({ startsAt: '2026-06-01T12:00' })
        assert.equal(row.startsAt, '2026-06-01T12:00:00.000Z')
        const again = await ok('updateCollectionOffering', {
          id: row.id,
          patch: { startsAt: row.startsAt },
        })
        assert.equal(again.row.startsAt, '2026-06-01T12:00:00.000Z')
        const found = await ok('listCollectionOffering', {
          filter: { startsAt: { equals: '2026-06-01T12:00:00Z' } },
        })
        assert.ok(found.rows.some((r: any) => r.id === row.id))
      })

      const BAD_VALUES: [string, object][] = [
        ['the key', { id: 'chosen' }],
        ['a column set by the server', { internalCode: 'mine' }],
        ['a secret column', { ownerSecret: 'mine' }],
        ['the version', { updatedAt: '2026-01-01T00:00:00.000Z' }],
        ['a column that does not exist', { admin: true }],
        ['a null the column does not take', { title: null }],
        ['text of another type', { title: 5 }],
        ['an empty title', { title: '' }],
        ['a title over its length', { title: 'x'.repeat(201) }],
        ['a slug over its length', { slug: 'x'.repeat(81) }],
        ['a body over its length', { body: 'x'.repeat(20001) }],
        ['a NUL character', { title: 'a\u0000b' }],
        ['a value outside the enum', { status: 'gone' }],
        ['a price under its minimum', { priceMinor: -1 }],
        ['a price with a fraction', { priceMinor: 1.5 }],
        ['a number the column cannot hold', { position: 3000000000 }],
        ['a truth that is a string', { featured: 'true' }],
        ['a time that is none', { startsAt: 'tomorrow' }],
        ['a day that does not exist', { startsAt: '2026-02-31T10:00:00Z' }],
        ['a script link', { salesUrl: 'javascript:alert(1)' }],
        ['a data link', { salesUrl: 'data:text/html,<script></script>' }],
        ['something that is no link', { salesUrl: 'checkout' }],
        ['an image key the caller made up', { imageKey: '../../etc/passwd' }],
      ]

      test('refuses bad input to a create and a patch, and stores nothing', async () => {
        const before = await everyOffering()
        const record = await get('o-1')
        for (const [what, bad] of BAD_VALUES) {
          await refusedWith(
            422,
            'createCollectionOffering',
            { values: values(bad) },
            `create with ${what}`
          )
          await refusedWith(
            422,
            'updateCollectionOffering',
            { id: 'o-1', patch: bad },
            `patch with ${what}`
          )
        }
        await refusedWith(422, 'createCollectionOffering', {
          values: { slug: 'only' },
        })
        await refusedWith(422, 'createCollectionOffering', {
          values: values(),
          id: 'chosen',
        })
        await refusedWith(422, 'updateCollectionOffering', {
          id: 'o-1',
          patch: {},
        })
        await refusedWith(422, 'updateCollectionOffering', {
          id: 'o-1',
          patch: { title: 'x' },
          where: '1=1',
        })
        await refusedWith(422, 'deleteCollectionOffering', {
          id: 'o-1',
          force: true,
        })
        assert.deepEqual(await everyOffering(), before)
        assert.deepEqual(await get('o-1'), record)
      })

      test('changes only the fields the patch names', async () => {
        const row = await create({ body: 'Keep', position: 3 })
        const { row: changed } = await ok('updateCollectionOffering', {
          id: row.id,
          patch: { title: 'Renamed' },
        })
        assert.deepEqual(
          { ...changed, updatedAt: row.updatedAt },
          { ...row, title: 'Renamed' }
        )
        assert.notEqual(changed.updatedAt, row.updatedAt)
        const { row: cleared } = await ok('updateCollectionOffering', {
          id: row.id,
          patch: { body: null },
        })
        assert.deepEqual([cleared.body, cleared.position], [null, 3])
      })

      test('what a visitor submitted cannot be changed', async () => {
        for (const patch of [
          { email: 'other@example.com' },
          { motivation: 'edited' },
          { createdAt: '2026-01-01T00:00:00Z' },
        ]) {
          await refusedWith(422, 'updateCollectionCourseApplication', {
            id: 'a-1',
            patch,
          })
        }
        const { row } = await ok(
          'updateCollectionCourseApplication',
          { id: 'a-1', patch: { status: 'rejected', note: 'No place left' } },
          as('clerk')
        )
        assert.equal(row.motivation, '<script>alert(1)</script>')
        assert.equal(row.note, 'No place left')
        assert.equal(
          (await app.rpc('createCollectionCourseApplication', {}, as('super')))
            .status,
          404
        )
        assert.equal(
          (await app.rpc('deleteCollectionCourseApplication', {}, as('super')))
            .status,
          404
        )
      })

      test('an update that expects an older version is a conflict', async () => {
        const seeded = await get('o-2')
        const { row } = await ok('updateCollectionOffering', {
          id: 'o-2',
          patch: { title: 'First' },
          expectedUpdatedAt: seeded.updatedAt,
        })
        await refusedWith(409, 'updateCollectionOffering', {
          id: 'o-2',
          patch: { title: 'Second' },
          expectedUpdatedAt: seeded.updatedAt,
        })
        assert.equal((await get('o-2')).title, 'First')
        await refusedWith(404, 'updateCollectionOffering', {
          id: 'none',
          patch: { title: 'x' },
          expectedUpdatedAt: row.updatedAt,
        })
      })

      test("a write that lands between an update's check and its write is not lost", async () => {
        const row = await create()
        await app.write('interleave', row.id)
        await refusedWith(409, 'updateCollectionOffering', {
          id: row.id,
          patch: { title: 'Mine' },
          expectedUpdatedAt: row.updatedAt,
        })
        // It did land in between, and the file says so.
        assert.equal(await app.read('interleaved'), row.id)
        assert.equal((await get(row.id)).title, 'Another editor')
      })

      test('what the database refuses is the caller to fix', async () => {
        const row = await create()
        await refusedWith(409, 'createCollectionOffering', {
          values: values({ slug: row.slug }),
        })
        await refusedWith(409, 'updateCollectionOffering', {
          id: row.id,
          patch: { slug: 'breath' },
        })
        await refusedWith(422, 'createCollectionOffering', {
          values: values({ therapistId: 'nobody' }),
        })
        // An offering refers to this therapist, and the reference restricts.
        await refusedWith(409, 'deleteCollectionTherapist', { id: 't-ada' })
        assert.equal(
          (await ok('getCollectionTherapist', { id: 't-ada' })).row.name,
          'Ada'
        )
      })

      test('deletes the one record', async () => {
        const row = await create()
        const count = (await everyOffering()).length
        assert.deepEqual(await ok('deleteCollectionOffering', { id: row.id }), {
          removed: true,
        })
        assert.equal((await everyOffering()).length, count - 1)
        await refusedWith(404, 'getCollectionOffering', { id: row.id })
        await refusedWith(404, 'deleteCollectionOffering', { id: row.id })
      })

      const fieldsOf = (answer: { body: any }) =>
        (answer.body?.payload?.fields ?? []).map(
          (f: { path: string[]; rule: string; limit?: number }) =>
            `${f.path.at(-1) ?? ''}:${f.rule}${f.limit === undefined ? '' : `:${f.limit}`}`
        )

      test('a refused create names each field and why', async () => {
        const empty = await refusedWith(422, 'createCollectionOffering', {
          values: {},
        })
        const fields = fieldsOf(empty)
        assert.ok(fields.includes('slug:required'), fields.join())
        assert.ok(fields.includes('title:required'), fields.join())
        const blank = await refusedWith(422, 'createCollectionOffering', {
          values: values({ title: '' }),
        })
        assert.ok(fieldsOf(blank).includes('title:minLength:1'))
        const blankTitle = await refusedWith(422, 'createCollectionOffering', {
          values: values({ title: '   ' }),
        })
        assert.deepEqual(fieldsOf(blankTitle), ['title:pattern'])
        const spaces = await refusedWith(422, 'createCollectionTherapist', {
          values: { name: '   ' },
        })
        assert.deepEqual(fieldsOf(spaces), ['name:pattern'])
        const nameless = await refusedWith(422, 'createCollectionTherapist', {
          values: { name: '' },
        })
        assert.ok(fieldsOf(nameless).includes('name:minLength:1'))
      })

      test('a refused patch names the field, and an empty one says nothing changed', async () => {
        const cleared = await refusedWith(422, 'updateCollectionOffering', {
          id: 'o-1',
          patch: { title: '' },
        })
        assert.deepEqual(fieldsOf(cleared).sort(), [
          'title:minLength:1',
          'title:pattern',
        ])
        const letters = await refusedWith(422, 'updateCollectionOffering', {
          id: 'o-1',
          patch: { position: 'abc' },
        })
        assert.deepEqual(fieldsOf(letters), ['position:type'])
        const nothing = await refusedWith(422, 'updateCollectionOffering', {
          id: 'o-1',
          patch: {},
        })
        assert.deepEqual(fieldsOf(nothing), [':nothingChanged'])
      })

      test('a taken value is named by its field', async () => {
        const taken = await refusedWith(409, 'createCollectionOffering', {
          values: values({ slug: 'breath' }),
        })
        assert.deepEqual(fieldsOf(taken), ['slug:taken'])
        const row = await create()
        const again = await refusedWith(409, 'updateCollectionOffering', {
          id: row.id,
          patch: { slug: 'breath' },
        })
        assert.deepEqual(fieldsOf(again), ['slug:taken'])
      })

      test('a taken value in a two-word field is named by the field, not the column', async () => {
        const row = await create({ urlSlug: 'summer-retreat' })
        const taken = await refusedWith(409, 'createCollectionOffering', {
          values: values({ urlSlug: 'summer-retreat' }),
        })
        assert.deepEqual(fieldsOf(taken), ['urlSlug:taken'])
        const other = await create()
        const again = await refusedWith(409, 'updateCollectionOffering', {
          id: other.id,
          patch: { urlSlug: 'summer-retreat' },
        })
        assert.deepEqual(fieldsOf(again), ['urlSlug:taken'])
        assert.equal((await get(row.id)).urlSlug, 'summer-retreat')
      })

      test('a link to a record that is gone is named by its field', async () => {
        const gone = await refusedWith(422, 'createCollectionOffering', {
          values: values({ therapistId: 'nobody-here' }),
        })
        assert.deepEqual(fieldsOf(gone), ['therapistId:linkGone'])
      })

      test('a record others point at is not deleted, and the answer says what points at it', async () => {
        const made = await ok('createCollectionTherapist', {
          values: { name: 'Linked' },
        })
        const therapist = made.row.id
        await create({ therapistId: therapist })
        await create({ therapistId: therapist })
        const links = await ok('countCollectionTherapistLinks', {
          id: therapist,
        })
        assert.deepEqual(links.linked, [
          {
            collection: 'offering',
            label: 'Offerings',
            field: 'therapistId',
            count: 2,
          },
        ])
        const refused = await refusedWith(
          409,
          'deleteCollectionTherapist',
          { id: therapist },
          'a linked therapist'
        )
        assert.deepEqual(refused.body.payload.linked, links.linked)
        await ok('getCollectionTherapist', { id: therapist })
      })

      test('a record nobody points at is deleted', async () => {
        const made = await ok('createCollectionTherapist', {
          values: { name: 'Alone' },
        })
        assert.deepEqual(
          await ok('countCollectionTherapistLinks', { id: made.row.id }),
          { linked: [] }
        )
        await ok('deleteCollectionTherapist', { id: made.row.id })
      })

      test('records each change by field name, never by value', async () => {
        const start = (await app.audited()).length
        const row = await create({ title: 'PRIVATE-TITLE' })
        await ok('updateCollectionOffering', {
          id: row.id,
          patch: { body: 'PRIVATE-BODY' },
        })
        await ok(
          'updateCollectionCourseApplication',
          { id: 'a-1', patch: { note: 'PRIVATE-NOTE' } },
          as('clerk')
        )
        await ok('deleteCollectionOffering', { id: row.id })
        // Refused, so there is nothing to record.
        await refusedWith(422, 'updateCollectionOffering', {
          id: 'o-1',
          patch: {},
        })
        await refusedWith(409, 'createCollectionOffering', {
          values: values({ slug: 'breath' }),
        })

        let events: any[] = []
        for (let wait = 0; wait < 50 && events.length < 4; wait++) {
          await new Promise((resolve) => setTimeout(resolve, 100))
          events = (await app.audited()).slice(start)
        }
        assert.deepEqual(
          events.map((e) => [e.type, e.userIdentity?.userId, e.metadata]),
          [
            [
              'collections.record.created',
              'super',
              {
                collection: 'offering',
                id: row.id,
                fields: ['slug', 'title'],
              },
            ],
            [
              'collections.record.updated',
              'super',
              { collection: 'offering', id: row.id, fields: ['body'] },
            ],
            [
              'collections.record.updated',
              'clerk',
              { collection: 'courseApplication', id: 'a-1', fields: ['note'] },
            ],
            [
              'collections.record.deleted',
              'super',
              { collection: 'offering', id: row.id, fields: [] },
            ],
          ]
        )
        assert.doesNotMatch(JSON.stringify(await app.audited()), /PRIVATE-/)
      })

      test('describeCollections names the writes a caller holds', async () => {
        const operations = async (user: keyof typeof GRANTS) => {
          const { collections } = await ok('describeCollections', {}, as(user))
          const offering = collections.find((c: any) => c.name === 'offering')
          return [
            offering.operations,
            Object.keys(offering.functions),
            offering.fields.some((f: any) => f.editable),
            offering.fields.some((f: any) => f.required),
          ]
        }
        assert.deepEqual(await operations('creator'), [
          ['read', 'create'],
          ['list', 'get', 'create'],
          true,
          true,
        ])
        assert.deepEqual(await operations('editor'), [
          ['read', 'edit'],
          ['list', 'get', 'update'],
          true,
          false,
        ])
        assert.deepEqual(await operations('deleter'), [
          ['read', 'delete'],
          ['list', 'get', 'delete'],
          false,
          false,
        ])
      })
    }
  )
}
