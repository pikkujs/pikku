import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildCollectionsModel } from '../../../../src/functions/wirings/collections/build-collection-model.js'
import { valueKind } from '../../../../src/functions/wirings/collections/collection-columns.js'
import { describeCollectionsModel } from '../../../../src/functions/wirings/collections/collection-description.js'
import { collectionFunctionNames } from '../../../../src/functions/wirings/collections/collection-names.js'
import { serializeCollectionFunctions } from '../../../../src/functions/wirings/collections/serialize-collection-functions.js'
import { serializeCollectionSchemas } from '../../../../src/functions/wirings/collections/serialize-collection-schemas.js'
import {
  testDeclaration,
  testTables,
} from '../../../../test-fixtures/collections/model-fixtures.js'
import { collectionTempDir } from '../../../../test-fixtures/collections/temp-dir.js'

const model = (declaration: Record<string, unknown> = testDeclaration()) =>
  buildCollectionsModel({
    declaration,
    tables: testTables(),
    buckets: ['site'],
  })

const functions = (built = model()) =>
  serializeCollectionFunctions(
    built,
    {
      functionLeaf: '#pikku/function',
      authLeaf: '#pikku/auth',
      errorLeaf: '#pikku/error',
      schemas: './collections.schemas.gen.js',
      runtime: './collection-runtime.gen.js',
      checkModule: (module) => `../../../${module.replace(/ts$/, 'js')}`,
    },
    []
  )

const exportsOf = (source: string) =>
  [...source.matchAll(/^export const (\w+) = pikkuFunc/gm)].map((m) => m[1])

const sourceOf = (source: string, name: string) => {
  const start = source.indexOf(`export const ${name} = pikkuFunc`)
  assert.notEqual(start, -1, name)
  return source.slice(start, source.indexOf('\n})\n', start))
}

const constant = (source: string, name: string): string[] =>
  JSON.parse(
    source.match(new RegExp(`const ${name} = (\\[.*\\]) as const`))![1]!
  )

const dirs: string[] = []
after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true })
})

const schemas = async (built = model()) => {
  const dir = await collectionTempDir('collection-schemas-')
  dirs.push(dir)
  const file = join(dir, 'collections.schemas.ts')
  await writeFile(file, serializeCollectionSchemas(built))
  return import(pathToFileURL(file).href)
}

describe('the generated collection functions', () => {
  test('are describeCollections and one for each operation a collection has', () => {
    assert.deepEqual(exportsOf(functions()), [
      'listCollectionOffering',
      'getCollectionOffering',
      'countCollectionOfferingLinks',
      'createCollectionOffering',
      'updateCollectionOffering',
      'createCollectionOfferingImageKeyUpload',
      'searchCollectionOfferingTherapistIdOptions',
      'listCollectionTherapist',
      'getCollectionTherapist',
      'countCollectionTherapistLinks',
      'describeCollections',
    ])
  })

  test('are the names checked for collisions, and no others', () => {
    const built = model()
    assert.deepEqual(
      exportsOf(functions(built)).sort(),
      [
        ...built.collections.flatMap(collectionFunctionNames),
        'describeCollections',
      ].sort()
    )
  })

  test('a collection that is only read gets no upload or options function', () => {
    const declaration: any = testDeclaration()
    delete declaration.offering.edit
    delete declaration.offering.create
    delete declaration.offering.groups
    delete declaration.offering.thumbnail
    delete declaration.offering.pii
    assert.deepEqual(exportsOf(functions(model(declaration))), [
      'listCollectionOffering',
      'getCollectionOffering',
      'countCollectionOfferingLinks',
      'listCollectionTherapist',
      'getCollectionTherapist',
      'countCollectionTherapistLinks',
      'describeCollections',
    ])
  })

  /** Offerings only read, showing the therapist each one links to. */
  const readOnlyWithReference = () => {
    const declaration: any = testDeclaration()
    for (const key of ['edit', 'create', 'groups', 'thumbnail', 'pii']) {
      delete declaration.offering[key]
    }
    declaration.offering.detail = ['therapistId']
    return model(declaration)
  }

  test('a collection that is only read gets an options function for a reference it reads', () => {
    const source = functions(readOnlyWithReference())
    assert.deepEqual(exportsOf(source), [
      'listCollectionOffering',
      'getCollectionOffering',
      'countCollectionOfferingLinks',
      'searchCollectionOfferingTherapistIdOptions',
      'listCollectionTherapist',
      'getCollectionTherapist',
      'countCollectionTherapistLinks',
      'describeCollections',
    ])
    const options = sourceOf(
      source,
      'searchCollectionOfferingTherapistIdOptions'
    )
    assert.match(
      options,
      /scopes: \['collections:offering:read', 'collections:therapist:read'\],\n {2}permissions: \{ collections: \[appCheck0\] \},/
    )
    assert.match(
      options,
      /\.select\('id'\)\s+\.select\(collectionText\('name'\)\)/
    )
  })

  test('a reference a collection only reads is described as a relation it cannot edit', () => {
    const [offering] = describeCollectionsModel(readOnlyWithReference())
    const field = offering!.fields.find((f) => f.name === 'therapistId')
    assert.deepEqual(
      [field!.input, field!.editable, field!.target, field!.optionsFunction],
      [
        'relation',
        false,
        'therapist',
        'searchCollectionOfferingTherapistIdOptions',
      ]
    )
  })

  test('the options of a reference a collection only reads take ids and answer titles', async () => {
    const {
      SearchCollectionOfferingTherapistIdOptionsInput: input,
      SearchCollectionOfferingTherapistIdOptionsOutput: output,
    } = await schemas(readOnlyWithReference())
    assert.ok(input.safeParse({ ids: ['t-1'], limit: 100 }).success)
    assert.ok(!input.safeParse({ ids: [] }).success)
    assert.ok(!input.safeParse({ limit: 101 }).success)
    assert.ok(output.safeParse({ rows: [{ id: 't-1', label: 'Ada' }] }).success)
  })

  test('the options of a read relation say they show titles', () => {
    const options = sourceOf(
      functions(readOnlyWithReference()),
      'searchCollectionOfferingTherapistIdOptions'
    )
    assert.match(
      options,
      /description: "collection: titles of Therapists shown as Therapist of Offerings",/
    )
    assert.match(
      sourceOf(functions(), 'searchCollectionOfferingTherapistIdOptions'),
      /description: "collection: Therapists to choose as Therapist of Offerings",/
    )
  })

  test('the options of a reference to its own collection ask for its read once', () => {
    const declaration: any = testDeclaration()
    declaration.therapist.list.columns = ['name', 'mentorId']
    const tables: any = testTables()
    tables.therapist.columns.mentorId = { references: 'therapist.id' }
    const built = buildCollectionsModel({
      declaration,
      tables,
      buckets: ['site'],
    })
    assert.match(
      sourceOf(functions(built), 'searchCollectionTherapistMentorIdOptions'),
      /scopes: \['collections:therapist:read'\],\n {2}input:/
    )
  })

  test('an upload asks the stored grants for what it is for', () => {
    const source = functions()
    assert.match(
      source,
      /const mayCreateCollectionOfferingImageKeyUpload = pikkuPermission\(\s+async \(\{ scopeService \}, data: \{ for: 'create' \| 'edit' \}, \{ session \}\) =>\s+collectionHolds\(\s*\['collections:offering:read', `collections:offering:\$\{data\.for\}`\]/
    )
    assert.match(
      sourceOf(source, 'createCollectionOfferingImageKeyUpload'),
      /permissions: \{ collections: \[mayCreateCollectionOfferingImageKeyUpload, appCheck0\] \},/
    )
  })

  test('options ask for the read of both collections, and for ids and titles', () => {
    const options = sourceOf(
      functions(),
      'searchCollectionOfferingTherapistIdOptions'
    )
    assert.match(
      options,
      /scopes: \['collections:offering:read', 'collections:therapist:read'\],/
    )
    assert.match(
      options,
      /\.select\('id'\)\s+\.select\(collectionText\('name'\)\)/
    )
  })

  test('a link is checked, then looked up, before anything is written', () => {
    const update = sourceOf(functions(), 'updateCollectionOffering')
    const may = update.indexOf("collectionMayLink('collections:therapist:read'")
    const found = update.indexOf('collectionLinked(')
    const write = update.indexOf('.updateTable(')
    assert.ok(may > 0 && may < found && found < write)
    assert.ok(update.indexOf('collectionUploaded(') < write)
  })

  test('a write wants read and its own grant, in the scopes and read again', () => {
    const source = functions()
    assert.match(
      source,
      /const holdsCollectionOfferingEdit = pikkuAuth\(async \(\{ scopeService \}, session\) =>\s+collectionHolds\(\s*\['collections:offering:read', 'collections:offering:edit'\],/
    )
    assert.match(
      sourceOf(source, 'updateCollectionOffering'),
      /audit: true,\n {2}scopes: \['collections:offering:read', 'collections:offering:edit'\],\n {2}permissions: \{ collections: \[holdsCollectionOfferingEdit, appCheck0\] \},/
    )
    assert.doesNotMatch(
      sourceOf(source, 'listCollectionOffering'),
      /holdsCollection/
    )
  })

  test('a timestamp is stored in one form, and an unlisted column never', () => {
    const write = sourceOf(functions(), 'createCollectionOffering')
    assert.match(
      write,
      /startsAt: collectionStoredDatetime\(values\.startsAt\),/
    )
    assert.doesNotMatch(write, /\.\.\.values|apiToken|sealedNote|meta:/)
  })

  test('each one asks for the read scope of its own collection', () => {
    const source = functions()
    assert.match(
      sourceOf(source, 'listCollectionOffering'),
      /expose: true,\n {2}readonly: true,\n {2}scopes: \['collections:offering:read'\],/
    )
    assert.match(
      sourceOf(source, 'getCollectionTherapist'),
      /scopes: \['collections:therapist:read'\],/
    )
  })

  test('select named columns, never a secret or an unlisted one', () => {
    const built = model()
    const source = functions(built)
    assert.doesNotMatch(source, /selectAll|apiToken|sealedNote/)
    for (const collection of built.collections) {
      const prefix = collection.name.replace(/([a-z])([A-Z])/g, '$1_$2')
      const times = collection.readColumns.filter(
        (column) => valueKind(collection.columns[column]!) === 'datetime'
      )
      assert.deepEqual(
        constant(source, `${prefix.toUpperCase()}_COLUMNS`),
        collection.readColumns.filter((column) => !times.includes(column))
      )
      for (const column of times) {
        assert.match(
          source,
          new RegExp(`\\.select\\(collectionText\\('${column}'\\)\\)`)
        )
      }
    }
  })

  test('put an app read check in one group, so it adds to the scope', () => {
    const declaration: any = testDeclaration()
    declaration.therapist.permissions = { read: 'src/checks.ts#isStaff' }
    const source = functions(model(declaration))
    assert.match(
      source,
      /import \{ isStaff as appCheck\d \} from '\.\.\/\.\.\/\.\.\/src\/checks\.js'/
    )
    assert.match(
      sourceOf(source, 'listCollectionTherapist'),
      /scopes: \['collections:therapist:read'\],\n {2}permissions: \{ collections: \[appCheck\d\] \},/
    )
    assert.match(
      sourceOf(source, 'describeCollections'),
      /therapist: \[holdsCollectionTherapistRead, appCheck\d\],/
    )
  })

  test('their input schemas accept the allowlists and nothing else', async () => {
    const built = model()
    const offering = built.collections.find((c) => c.name === 'offering')!
    const { ListCollectionOfferingInput, GetCollectionOfferingInput } =
      await schemas(built)
    const accepts = (value: unknown) =>
      ListCollectionOfferingInput.safeParse(value).success

    for (const column of offering.list.filter) {
      assert.ok(
        ListCollectionOfferingInput.shape.filter,
        `${column} should be filterable`
      )
    }
    for (const column of offering.list.sort) {
      assert.ok(accepts({ sort: [{ column, direction: 'asc' }] }), column)
    }
    for (const column of Object.keys(offering.columns)) {
      if (!offering.list.sort.includes(column)) {
        assert.ok(!accepts({ sort: [{ column, direction: 'asc' }] }), column)
      }
      if (!offering.list.filter.includes(column)) {
        assert.ok(!accepts({ filter: { [column]: { equals: 'x' } } }), column)
      }
    }
    assert.ok(accepts({ limit: 100, cursor: '200' }))
    assert.ok(!accepts({ limit: 101 }))
    assert.ok(!accepts({ cursor: '01' }))
    assert.ok(!accepts({ where: '1=1' }))
    assert.ok(
      !GetCollectionOfferingInput.safeParse({ id: 'a', all: true }).success
    )
  })

  test('a collection with nothing to filter, sort or search takes none', async () => {
    const declaration: any = testDeclaration()
    declaration.therapist.list = {
      columns: ['name'],
      noFilter: ['name', 'id'],
      noSort: ['name', 'id'],
    }
    const { ListCollectionTherapistInput } = await schemas(model(declaration))
    assert.deepEqual(Object.keys(ListCollectionTherapistInput.shape), [
      'cursor',
      'limit',
    ])
  })

  test('a list opens in the order list.sort names and still sorts by any column', async () => {
    const declaration: any = testDeclaration()
    declaration.therapist.list = {
      columns: ['name'],
      sort: ['name'],
      noSort: ['id'],
    }
    const built = model(declaration)
    const source = functions(built)
    assert.match(
      source,
      /THERAPIST_INITIAL_SORT = \[\{"column":"name","direction":"asc"\}\] as const/
    )
    assert.match(source, /input\.sort \?\? THERAPIST_INITIAL_SORT/)
    const { ListCollectionTherapistInput } = await schemas(built)
    const sorts = (column: string) =>
      ListCollectionTherapistInput.safeParse({
        sort: [{ column, direction: 'asc' }],
      }).success
    assert.ok(sorts('name'))
    assert.ok(!sorts('id'))
  })

  test('the description is accepted by its own output schema', async () => {
    const { DescribeCollectionOutput } = await schemas()
    const collections = JSON.parse(
      JSON.stringify(describeCollectionsModel(model()))
    )
    assert.deepEqual(DescribeCollectionOutput.parse({ collections }), {
      collections,
    })
  })

  test('a private image is signed for a few minutes, a public one is not', () => {
    const privateGet = sourceOf(functions(), 'getCollectionOffering')
    assert.match(privateGet, /record\.imageKey, 'private'\)/)
    const declaration: any = testDeclaration()
    declaration.offering.publicRead = true
    const publicSource = functions(model(declaration))
    assert.match(
      sourceOf(publicSource, 'getCollectionOffering'),
      /record\.imageKey, 'public'\)/
    )
    assert.match(
      sourceOf(publicSource, 'createCollectionOfferingImageKeyUpload'),
      /visibility: 'public'/
    )
    assert.match(publicSource, /visibility: 'public',/)
  })

  test('a list that shows an image carries a link for each row', () => {
    const list = sourceOf(functions(), 'listCollectionOffering')
    assert.match(list, /func: async \(\{ kysely, content \}, input\)/)
    assert.match(
      list,
      /previewUrls: await collectionRowPreviews\(content, page, 'id'/
    )
    const therapist = sourceOf(functions(), 'listCollectionTherapist')
    assert.doesNotMatch(therapist, /previewUrls/)
  })

  test('a replaced or deleted image is dropped once the write is done', () => {
    const update = sourceOf(functions(), 'updateCollectionOffering')
    assert.ok(
      update.indexOf('const previous') <
        update.indexOf('collectionDropFiles') &&
        update.indexOf('collectionDropFiles') <
          update.indexOf("collectionAudit(auditLog, 'updated'")
    )
  })

  test('a delete of a record others point at checks, and again if the database refuses', () => {
    const declaration: any = testDeclaration()
    declaration.therapist.delete = true
    const remove = sourceOf(
      functions(model(declaration)),
      'deleteCollectionTherapist'
    )
    assert.match(
      remove,
      /collectionRefuseLinked\(await collectionLinks\(kysely, services, session, id, THERAPIST_LINKS\)\)/
    )
    assert.match(
      remove,
      /error instanceof ConflictError\) collectionRefuseLinked/
    )
    assert.match(
      functions(model(declaration)),
      /THERAPIST_LINKS: CollectionLinkSource\[\] = \[\n  \{ table: 'offering', column: 'therapistId', collection: 'offering', label: "Offerings", check: appCheck0 \},/
    )
  })

  test('a record that points at itself is not counted against its own delete', () => {
    const declaration: any = testDeclaration()
    declaration.therapist.delete = true
    const tables: any = testTables()
    tables.therapist.columns.mentorId = { references: 'therapist.id' }
    const source = functions(
      buildCollectionsModel({ declaration, tables, buckets: ['site'] })
    )
    assert.match(
      source,
      /\{ table: 'therapist', column: 'mentorId', collection: 'therapist', label: "[^"]+"(, check: \w+)?, primaryKey: 'id' \}/
    )
    assert.match(
      source,
      /\{ table: 'offering', column: 'therapistId', collection: 'offering', label: "Offerings", check: appCheck0 \},/
    )
  })

  test('a required text is neither empty nor only spaces', async () => {
    const { CreateCollectionOfferingInput: input } = await schemas()
    const ok = { values: { title: 'Breath' } }
    assert.equal(input.safeParse(ok).success, true)
    assert.equal(input.safeParse({ values: { title: '' } }).success, false)
    assert.equal(input.safeParse({ values: { title: '   ' } }).success, false)
  })
})
