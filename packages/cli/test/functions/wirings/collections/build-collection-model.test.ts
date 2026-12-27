import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCollectionsModel } from '../../../../src/functions/wirings/collections/build-collection-model.js'
import {
  collectionFunctionNames,
  defaultLabel,
} from '../../../../src/functions/wirings/collections/collection-names.js'
import { describeCollectionsModel } from '../../../../src/functions/wirings/collections/collection-description.js'
import { collections as addonCollections } from '../../../../test-fixtures/collection-addon/db/collections.js'
import { tables as addonTables } from '../../../../test-fixtures/collection-addon/db/tables.js'
import {
  testDeclaration,
  testTables,
} from '../../../../test-fixtures/collections/model-fixtures.js'

type Declaration = Record<string, any>

const build = (change?: (declaration: Declaration, tables: any) => void) => {
  const declaration: Declaration = testDeclaration()
  const tables: any = testTables()
  change?.(declaration, tables)
  return buildCollectionsModel({ declaration, tables, buckets: ['site'] })
}

describe('buildCollectionsModel', () => {
  test('reads a double column as a number, like a real one', () => {
    for (const type of ['real', 'double']) {
      const [offering] = build((declaration, tables) => {
        tables.offering.columns.rating = { type, security: 'public' }
        declaration.offering.edit.rating = true
      }).collections
      assert.equal(offering!.columns.rating!.family, 'real', type)
      assert.equal(
        offering!.fields.find((f) => f.name === 'rating')!.input,
        'number',
        type
      )
    }
  })

  test('the declaration every refusal below starts from is accepted', () => {
    const [offering, therapist] = build().collections
    assert.equal(offering!.primaryKey, 'id')
    assert.deepEqual(
      offering!.fields.map((f) => [f.name, f.input]),
      [
        ['title', 'text'],
        ['status', 'select'],
        ['body', 'richtext'],
        ['imageKey', 'image'],
        ['priceMinor', 'money'],
        ['currency', 'text'],
        ['therapistId', 'relation'],
        ['startsAt', 'datetime'],
        ['contactEmail', 'email'],
      ]
    )
    assert.deepEqual(offering!.listColumns, [
      'id',
      'title',
      'status',
      'startsAt',
      'priceMinor',
      'imageKey',
      'currency',
      'body',
      'therapistId',
      'internalCode',
      'shortCode',
      'updatedAt',
    ])
    assert.ok(offering!.readColumns.includes('updatedAt'))
    assert.ok(offering!.readColumns.includes('internalCode'))
    assert.ok(!offering!.readColumns.includes('apiToken'))
    assert.deepEqual(offering!.deletesAlso, ['offeringNote'])
    assert.deepEqual(offering!.checks, {
      read: { module: 'src/checks.ts', exportName: 'mayRead' },
    })
    assert.equal(therapist!.create, false)
    assert.equal(therapist!.edit, false)
    assert.equal(therapist!.delete, false)
  })

  test('a reference column set to true is a relation, with its checks', () => {
    const { collections } = build((d) => {
      d.offering.edit.therapistId = true
    })
    const field = collections[0]!.fields.find((f) => f.name === 'therapistId')
    assert.equal(field!.input, 'relation')
    assert.equal(field!.target, 'therapist')
  })

  /** The offering collection with nothing to write, reading `detail`. */
  const readOnly = (detail: string[], change?: (tables: any) => void) =>
    build((d, t) => {
      for (const key of ['edit', 'create', 'groups', 'thumbnail', 'pii']) {
        delete d.offering[key]
      }
      d.offering.detail = detail
      change?.(t)
    }).collections[0]!

  test('a read reference to a collection is a relation for reading', () => {
    const offering = readOnly(['therapistId'])
    assert.equal(offering.edit, false)
    assert.deepEqual(offering.fields, [])
    assert.deepEqual(offering.readRelations, [
      {
        name: 'therapistId',
        label: 'Therapist',
        input: 'relation',
        target: 'therapist',
      },
    ])
  })

  test('an edited relation is not a read relation as well', () => {
    assert.deepEqual(build().collections[0]!.readRelations, [])
  })

  test('a reference the collection does not read is no relation', () => {
    assert.deepEqual(readOnly(['internalCode']).readRelations, [])
  })

  test('a read reference to a table with no collection stays a plain value', () => {
    const offering = readOnly(['roomId'], (t) => {
      t.room = { columns: { id: { type: 'key', primaryKey: true } } }
      t.offering.columns.roomId = { references: 'room.id' }
    })
    assert.deepEqual(offering.readRelations, [])
  })

  test('a read reference to a column other than the primary key stays a plain value', () => {
    const offering = readOnly(['therapistName'], (t) => {
      t.offering.columns.therapistName = {
        type: 'text',
        references: 'therapist.name',
      }
    })
    assert.deepEqual(offering.readRelations, [])
  })

  test('a collection that writes also gets a relation for a reference it reads and does not edit', () => {
    const offering = build((d, t) => {
      t.offering.columns.coachId = { references: 'therapist.id' }
      d.offering.detail = ['internalCode', 'coachId']
    }).collections[0]!
    assert.equal(offering.create, true)
    assert.deepEqual(
      offering.readRelations.map((r) => [r.name, r.target]),
      [['coachId', 'therapist']]
    )
    assert.ok(
      collectionFunctionNames(offering).includes(
        'searchCollectionOfferingCoachIdOptions'
      )
    )
  })

  test('a read reference to the collection itself is a relation', () => {
    const therapist = build((d, t) => {
      t.therapist.columns.mentorId = { references: 'therapist.id' }
      d.therapist.list.columns = ['name', 'mentorId']
    }).collections[1]!
    assert.deepEqual(
      therapist.readRelations.map((r) => [r.name, r.target]),
      [['mentorId', 'therapist']]
    )
  })

  /** Read-only `booking` and `bookingRoom`, whose options names collide. */
  const colliding = (roomEdits: boolean) =>
    buildCollectionsModel({
      declaration: {
        therapist: {
          label: 'Therapists',
          title: 'name',
          list: { columns: ['name'] },
        },
        booking: {
          label: 'Bookings',
          title: 'label',
          list: { columns: ['label', 'roomOwnerId'] },
        },
        bookingRoom: {
          label: 'Rooms',
          title: 'label',
          list: { columns: ['label', 'ownerId'] },
          ...(roomEdits ? { edit: { ownerId: 'relation' } } : {}),
        },
      },
      tables: {
        therapist: testTables().therapist!,
        booking: {
          columns: {
            id: { type: 'key', primaryKey: true },
            label: { type: 'text', required: true },
            roomOwnerId: { references: 'therapist.id' },
          },
        },
        bookingRoom: {
          columns: {
            id: { type: 'key', primaryKey: true },
            label: { type: 'text', required: true },
            ownerId: { references: 'therapist.id' },
          },
        },
      } as any,
      buckets: [],
    }).collections

  test('a read relation whose options name is taken stays a plain value, and the build passes', () => {
    const [, booking, room] = colliding(false)
    assert.deepEqual(
      booking!.readRelations.map((r) => r.name),
      ['roomOwnerId']
    )
    assert.deepEqual(room!.readRelations, [])
  })

  test('an edited relation keeps its options name over a read relation declared before it', () => {
    const [, booking, room] = colliding(true)
    assert.deepEqual(booking!.readRelations, [])
    assert.deepEqual(
      room!.fields.map((f) => [f.name, f.input]),
      [['ownerId', 'relation']]
    )
  })

  const wiredNotes = {
    name: 'notes',
    package: '@collection-fixture/notes',
    tables: addonTables as any,
    collections: structuredClone(addonCollections) as any,
  }

  test("a read reference to an addon's collection stays a plain value", () => {
    const { collections } = buildCollectionsModel({
      declaration: {
        notesNote: { from: 'notes' },
        notesReply: { from: 'notes' },
        memo: { label: 'Memos', title: 'id', list: { columns: ['noteId'] } },
      },
      tables: {
        memo: {
          columns: {
            id: { type: 'key', primaryKey: true },
            noteId: { type: 'key', references: 'notesNote.id' },
          },
        },
      } as any,
      buckets: [],
      addons: [wiredNotes],
    })
    for (const collection of collections) {
      assert.deepEqual(collection.readRelations, [], collection.name)
    }
  })

  test("an addon's own build has no read relations", () => {
    const { collections } = buildCollectionsModel({
      declaration: structuredClone(addonCollections) as any,
      tables: addonTables as any,
      buckets: [],
      addon: true,
    })
    const reply = collections.find((c) => c.name === 'notesReply')!
    assert.ok(reply.readColumns.includes('noteId'))
    assert.deepEqual(reply.readRelations, [])
  })

  test("an addon's collection keeps its named lists and has no starting order", () => {
    const { collections } = buildCollectionsModel({
      declaration: {
        notesNote: { from: 'notes' },
        notesReply: { from: 'notes' },
      },
      tables: {} as any,
      buckets: [],
      addons: [wiredNotes],
    })
    const note = collections.find((c) => c.name === 'notesNote')!
    assert.deepEqual(note.list.filter, ['state', 'remindAt'])
    assert.deepEqual(note.list.sort, ['title'])
    assert.deepEqual(note.list.initialSort, [])
    const described = describeCollectionsModel({ collections }).find(
      (c) => c.name === 'notesNote'
    )!
    assert.deepEqual(described.list.filter, ['state', 'remindAt'])
    assert.deepEqual(described.list.sort, ['title'])
    assert.deepEqual(described.list.initialSort, [])
  })

  test("an addon's own build names its columns, refuses true, and refuses initialSort", () => {
    const build = (note: object) => {
      const declaration: any = structuredClone(addonCollections)
      Object.assign(declaration.notesNote.list, note)
      return buildCollectionsModel({
        declaration,
        tables: addonTables as any,
        buckets: [],
        addon: true,
      }).collections.find((c) => c.name === 'notesNote')!
    }
    const open = build({ filter: undefined, sort: undefined })
    assert.deepEqual(open.list.filter, [])
    assert.deepEqual(open.list.sort, [])
    assert.throws(
      () => build({ sort: true }),
      /list.sort cannot be true on an addon's collection: an addon must name its columns/
    )
    assert.throws(
      () => build({ filter: true }),
      /list.filter cannot be true on an addon's collection/
    )
    assert.throws(
      () => build({ initialSort: ['title'] }),
      /list.initialSort is not allowed on an addon/
    )
  })

  const refusals: [string, (d: Declaration, tables: any) => void, RegExp][] = [
    [
      'no collection',
      (d) => {
        delete d.offering
        delete d.therapist
      },
      /declares no collection/,
    ],
    [
      'a name that cannot be a scope segment',
      (d) => {
        d['a:b'] = d.therapist
      },
      /cannot name a collection/,
    ],
    [
      'a table db/tables.ts does not declare',
      (d) => {
        d.blogPost = d.therapist
      },
      /declares no table 'blogPost'/,
    ],
    [
      'an addon opt-in naming an addon that is not wired',
      (d) => {
        d.blogPost = { from: 'blog' }
      },
      /no addon wired under that name/,
    ],
    [
      'an unknown setting',
      (d) => {
        d.offering.delte = true
      },
      /unknown setting 'delte'/,
    ],
    [
      'an unknown list setting',
      (d) => {
        d.offering.list.filters = []
      },
      /unknown list setting 'filters'/,
    ],
    [
      'an unknown column',
      (d) => {
        d.offering.detail = ['titel']
      },
      /"titel", which is no column/,
    ],
    [
      'a composite primary key',
      (_d, t) => {
        delete t.offering.columns.id.primaryKey
        t.offering.primaryKey = ['id', 'title']
      },
      /single-column primary key/,
    ],
    [
      'no label',
      (d) => {
        delete d.offering.label
      },
      /'label' must be/,
    ],
    [
      'no list columns',
      (d) => {
        d.therapist.list = { columns: [] }
      },
      /at least one column/,
    ],
    [
      'a column listed twice',
      (d) => {
        d.therapist.list.columns = ['name', 'name']
      },
      /names a column twice/,
    ],
    [
      'a filter on personal data',
      (d) => {
        d.offering.list.filter = ['contactEmail']
      },
      /list.filter names 'contactEmail', which is personal data/,
    ],
    [
      'a filter on a secret column',
      (d) => {
        d.offering.list.filter = ['apiToken']
      },
      /list.filter names 'apiToken', which is secret/,
    ],
    [
      'a filter on a column that is no column',
      (d) => {
        d.offering.list.filter = ['nope']
      },
      /which is no column of the table/,
    ],
    [
      'a sort on a rich text',
      (d) => {
        d.offering.list.sort = ['body']
      },
      /list.sort names 'body', which has no order/,
    ],
    [
      'a search on an unlisted column',
      (d) => {
        d.offering.list.search = ['body']
      },
      /list.search names 'body'/,
    ],
    [
      'a search on personal data',
      (d) => {
        d.offering.list.columns.push('contactEmail')
        d.offering.list.search = ['contactEmail']
      },
      /list.search names 'contactEmail', which is personal data/,
    ],
    [
      'a search on a column that is not text',
      (d) => {
        d.offering.list.search = ['priceMinor']
      },
      /not a text column/,
    ],
    [
      'a secret column in the list',
      (d) => {
        d.offering.list.columns.push('apiToken')
      },
      /'apiToken', which is secret/,
    ],
    [
      'a secret column in detail',
      (d) => {
        d.offering.detail = ['apiToken']
      },
      /'apiToken', which is secret/,
    ],
    [
      'a secret column as title',
      (d) => {
        d.offering.title = 'apiToken'
      },
      /'apiToken', which is secret/,
    ],
    [
      'a sealed column',
      (d) => {
        d.offering.detail = ['sealedNote']
      },
      /held sealed/,
    ],
    [
      'a json column',
      (d) => {
        d.offering.detail = ['meta']
      },
      /'meta', which is a json column/,
    ],
    [
      'a column of json kind',
      (d) => {
        d.offering.edit.tags = true
      },
      /'tags', which is a json column/,
    ],
    [
      'a column with no declared type',
      (d, t) => {
        t.offering.columns.loose = {}
        d.offering.detail = ['loose']
      },
      /declares no type/,
    ],
    [
      'an unknown input',
      (d) => {
        d.offering.edit.body = 'markdown'
      },
      /unknown input "markdown"/,
    ],
    [
      'an unknown field setting',
      (d) => {
        d.offering.edit.body = { input: 'richtext', rows: 4 }
      },
      /unknown edit.body setting 'rows'/,
    ],
    [
      'tags outside an addon',
      (d) => {
        d.offering.edit.body = 'tags'
      },
      /only an addon/,
    ],
    [
      'richtext on a number',
      (d) => {
        d.offering.edit.priceMinor = 'richtext'
      },
      /'richtext' needs a free text column/,
    ],
    [
      'longtext on an enum',
      (d) => {
        d.offering.edit.status = 'longtext'
      },
      /'longtext' needs a free text column/,
    ],
    [
      'an image on a number',
      (d) => {
        d.offering.edit.priceMinor = { ...d.offering.edit.imageKey }
      },
      /'image' needs a free text column/,
    ],
    [
      'an image column too short for its key',
      (d) => {
        d.offering.edit.shortCode = { ...d.offering.edit.imageKey }
      },
      /the column holds 20/,
    ],
    [
      'a bare image',
      (d) => {
        d.offering.edit.imageKey = 'image'
      },
      /'image' needs its settings/,
    ],
    [
      'an undeclared bucket',
      (d) => {
        d.offering.edit.imageKey.bucket = 'other'
      },
      /not in content.buckets/,
    ],
    [
      'an accepted type that is no image',
      (d) => {
        d.offering.edit.imageKey.accept = ['image/svg+xml']
      },
      /'accept' must list image types/,
    ],
    [
      'no size limit',
      (d) => {
        delete d.offering.edit.imageKey.maxBytes
      },
      /'maxBytes' must be/,
    ],
    [
      'money on text',
      (d) => {
        d.offering.edit.title = { input: 'money', currency: 'EUR' }
      },
      /needs an integer column/,
    ],
    [
      'money with no currency',
      (d) => {
        delete d.offering.edit.priceMinor.currency
      },
      /'currency' must be a column/,
    ],
    [
      'a currency that is neither column nor code',
      (d) => {
        d.offering.edit.priceMinor.currency = 'euro'
      },
      /'currency' must be a column/,
    ],
    [
      'a relation with no reference',
      (d) => {
        d.offering.edit.body = 'relation'
      },
      /needs a column with 'references'/,
    ],
    [
      'a relation to a table that is no collection',
      (d) => {
        delete d.therapist
      },
      /which is not a collection/,
    ],
    [
      'a relation to a column that is not the key',
      (_d, t) => {
        t.offering.columns.therapistId.references = 'therapist.name'
      },
      /must point at the primary key/,
    ],
    [
      'editing an input:false column',
      (d) => {
        d.offering.edit.internalCode = true
      },
      /`input: false`/,
    ],
    [
      'editing the primary key',
      (d) => {
        d.offering.edit.id = true
      },
      /primary key is never edited/,
    ],
    [
      'editing a submitted column',
      (d) => {
        d.offering.create = false
        d.offering.submitted = ['body']
      },
      /visitor submitted is read-only/,
    ],
    [
      'creating submitted records',
      (d) => {
        d.offering.submitted = ['internalCode']
      },
      /submission is a hand-written function/,
    ],
    [
      'create with no field',
      (d) => {
        d.therapist.create = true
      },
      /names no field to create/,
    ],
    [
      'create that cannot fill a required column',
      (d, t) => {
        t.offering.columns.slug = { type: 'text', required: true }
      },
      /nothing fills the required column 'slug'/,
    ],
    [
      'create that cannot fill an integer key',
      (d, t) => {
        t.therapist.columns.id = { type: 'integer', primaryKey: true }
        t.offering.columns.therapistId = {
          type: 'integer',
          references: 'therapist.id',
        }
        d.therapist.create = true
        d.therapist.edit = { name: true }
      },
      /nothing fills the required column 'id'/,
    ],
    [
      'create that is not a boolean',
      (d) => {
        d.offering.create = 'yes'
      },
      /'create' must be true or false/,
    ],
    [
      'delete that cascades',
      (d) => {
        d.offering.delete = true
      },
      /also delete or clear rows of offeringNote/,
    ],
    [
      'a group naming an uneditable field',
      (d) => {
        d.offering.groups[0].fields = ['internalCode']
      },
      /which is not in 'edit'/,
    ],
    [
      'a thumbnail that is no image field',
      (d) => {
        d.offering.thumbnail = 'title'
      },
      /must be an image field/,
    ],
    [
      'personal data not named in pii',
      (d) => {
        d.offering.pii = []
      },
      /'contactEmail' is personal data/,
    ],
    [
      'pii naming no column',
      (d) => {
        d.offering.pii = ['contactEmail', 'phone']
      },
      /pii names "phone"/,
    ],
    [
      'a check that is not module#export',
      (d) => {
        d.offering.permissions.read = 'mayRead'
      },
      /'<module>#<export>'/,
    ],
    [
      'a check outside the project',
      (d) => {
        d.offering.permissions.read = '../other.ts#mayRead'
      },
      /'<module>#<export>'/,
    ],
    [
      'a check with an absolute path',
      (d) => {
        d.offering.permissions.read = '/etc/checks.ts#mayRead'
      },
      /'<module>#<export>'/,
    ],
    [
      'a check on a disabled operation',
      (d) => {
        d.offering.permissions.delete = 'src/checks.ts#mayRead'
      },
      /an operation the collection does not have/,
    ],
    [
      'an unknown permissions key',
      (d) => {
        d.offering.permissions.publish = 'src/checks.ts#mayRead'
      },
      /unknown permissions key 'publish'/,
    ],
  ]

  for (const [what, change, message] of refusals) {
    test(`refuses ${what}`, () => {
      assert.throws(() => build(change), message)
    })
  }

  test('refuses a delete that would clear a reference', () => {
    assert.throws(
      () =>
        build((d, t) => {
          t.offering.columns.therapistId.onDelete = 'setNull'
          d.therapist.delete = true
        }),
      /therapist: delete is on, but .* offering through 'cascade' or 'setNull'/
    )
  })

  test('allows a delete the database would refuse on its own', () => {
    const { collections } = build((d) => {
      d.therapist.delete = true
    })
    assert.equal(collections[1]!.delete, true)
  })

  test('refuses two collections whose functions share a name', () => {
    assert.throws(
      () =>
        build((d, t) => {
          t.a = {
            columns: { id: t.therapist.columns.id, b: { type: 'text' } },
          }
          t.aBUpload = t.therapist
          d.a = {
            label: 'A',
            title: 'id',
            list: { columns: ['id'] },
            edit: { b: { ...d.offering.edit.imageKey } },
          }
          d.aBUpload = {
            label: 'B',
            title: 'name',
            list: { columns: ['name'] },
            edit: { name: true },
            create: true,
          }
        }),
      /a and aBUpload would both generate 'createCollectionABUpload'/
    )
  })

  test('a label drops the ending that says how a column is stored', () => {
    const { collections } = buildCollectionsModel({
      declaration: {
        offering: {
          label: 'Offerings',
          title: 'title',
          list: { columns: ['title'] },
          edit: {
            title: true,
            therapistId: 'relation',
            priceMinor: { input: 'money', currency: 'EUR' },
            imageKey: {
              input: 'image',
              bucket: 'site',
              accept: ['image/png'],
              maxBytes: 1000,
            },
          },
        },
        therapist: {
          label: 'Therapists',
          title: 'name',
          list: { columns: ['name'] },
        },
      },
      tables: testTables(),
      buckets: ['site'],
    })
    const labels = Object.fromEntries(
      collections[0]!.fields.map((f) => [f.name, f.label])
    )
    assert.deepEqual(labels, {
      title: 'Title',
      therapistId: 'Therapist',
      priceMinor: 'Price',
      imageKey: 'Image',
    })
  })

  test('defaultLabel keeps a name that is only the ending, and an input it does not trim', () => {
    assert.equal(defaultLabel('id', 'relation'), 'Id')
    assert.equal(defaultLabel('page_id', 'relation'), 'Page')
    assert.equal(defaultLabel('amount_minor_units', 'money'), 'Amount')
    assert.equal(defaultLabel('amountCents', 'money'), 'Amount')
    assert.equal(defaultLabel('photoPath', 'image'), 'Photo')
    assert.equal(defaultLabel('offerKey', 'text'), 'Offer key')
    assert.equal(defaultLabel('paid'), 'Paid')
  })

  test('an image is public when the collection is read by visitors, unless the field says otherwise', () => {
    const imageOf = (change: (d: Declaration) => void) => {
      const built = build((d) => change(d))
      return built.collections[0]!.fields.find((f) => f.name === 'imageKey')!
        .image!.public
    }
    assert.equal(
      imageOf(() => {}),
      false
    )
    assert.equal(
      imageOf((d) => (d.offering.publicRead = true)),
      true
    )
    assert.equal(
      imageOf((d) => {
        d.offering.publicRead = true
        d.offering.edit.imageKey.public = false
      }),
      false
    )
    assert.equal(
      imageOf((d) => (d.offering.edit.imageKey.public = true)),
      true
    )
    assert.throws(
      () => build((d) => (d.offering.publicRead = 'yes')),
      /publicRead/
    )
    assert.throws(
      () =>
        build((d) => {
          d.offering.publicRead = true
          d.offering.edit.imageKey.public = 'false'
        }),
      /edit\.imageKey: 'public' must be true or false/
    )
  })

  test('a collection knows which tables point at its records', () => {
    const [offering, therapist] = build().collections
    assert.deepEqual(therapist!.linkedFrom, [
      { table: 'offering', column: 'therapistId', collection: 'offering' },
    ])
    assert.deepEqual(offering!.linkedFrom, [
      { table: 'offeringNote', column: 'offeringId', collection: null },
    ])
  })
})
