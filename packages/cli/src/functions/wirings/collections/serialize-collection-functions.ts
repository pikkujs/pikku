/**
 * A project's collection functions, written into the project. They are plain
 * Pikku functions over the app's own Kysely, so its scopes, permissions,
 * validation and `--security` lint apply to them as to any other.
 */
import type { CollectionOperation } from '@pikku/core/collections'
import type {
  CollectionCheck,
  CollectionsModel,
  CollectionModel,
  CollectionModelField,
  CollectionModelImageField,
} from './collection-model.types.js'
import {
  imageExtensions,
  imagePrefix,
  valueKind,
} from './collection-columns.js'
import {
  imageFields,
  isServerFilledKey,
  relationTarget,
  stampedColumn,
} from './build-collection-model.js'
import { describeCollectionsModel } from './collection-description.js'
import {
  DESCRIBE_FUNCTION,
  createFunction,
  deleteFunction,
  getFunction,
  linksFunction,
  listFunction,
  optionsFields,
  optionsFunction,
  pascal,
  updateFunction,
  uploadFunction,
} from './collection-names.js'
import {
  listedImages,
  rowType,
  schemaName,
} from './serialize-collection-schemas.js'
import { addonCollectionSource } from './serialize-collection-addon-functions.js'
import {
  filterColumns,
  guards,
  holder,
  holds,
  kinds,
  upperSnake,
  type Alias,
} from './serialize-collection-guards.js'

export interface CollectionImportPaths {
  functionLeaf: string
  authLeaf: string
  errorLeaf: string
  schemas: string
  runtime: string
  /** What a write stamps its created and updated dates with, as source. */
  stamp: string
  /** The path the generated file imports an app check's module by. */
  checkModule: (module: string) => string
}

const OPERATIONS: CollectionOperation[] = ['create', 'edit', 'delete']

/** One import for every app check, however many collections name it. */
const checkImports = (
  model: CollectionsModel,
  paths: CollectionImportPaths
) => {
  const aliases = new Map<string, string>()
  const lines: string[] = []
  const alias = ({ module, exportName }: CollectionCheck) => {
    const key = `${module}#${exportName}`
    let name = aliases.get(key)
    if (!name) {
      name = `appCheck${aliases.size}`
      aliases.set(key, name)
      lines.push(
        `import { ${exportName} as ${name} } from '${paths.checkModule(module)}'`
      )
    }
    return name
  }
  for (const collection of model.collections) {
    for (const check of Object.values(collection.checks)) alias(check)
  }
  return { lines, alias }
}

const visibility = (field: CollectionModelImageField) =>
  field.image.public ? 'public' : 'private'

const isTime = (collection: CollectionModel, column: string) =>
  valueKind(collection.columns[column]!) === 'datetime'

const plainColumns = (collection: CollectionModel, columns: string[]) =>
  columns.filter((column) => !isTime(collection, column))

/** The selects that read each timestamp as text. */
const timeSelects = (collection: CollectionModel, columns: string[]) =>
  columns
    .filter((column) => isTime(collection, column))
    .map((column) => `.select(collectionText('${column}'))`)
    .join('')

/** The date columns a write stamps: a create sets both, an update the updated date. */
const stampedColumns = (
  collection: CollectionModel,
  operation: 'create' | 'update'
): string[] => {
  const { createdAt, updatedAt } = collection.timestamps
  return [operation === 'create' ? createdAt : undefined, updatedAt].filter(
    (column): column is string => column !== undefined
  )
}

/** Where a sort looks: the column, or the title of the record a relation links. */
const sortSpec = (model: CollectionsModel, collection: CollectionModel) =>
  `{ ${collection.list.sort
    .map((column) => {
      const target = [...collection.fields, ...collection.readRelations].find(
        (field) => field.name === column && field.input === 'relation'
      )?.target
      const linked = target ? relationTarget(model, target) : undefined
      const via = linked
        ? `, via: { table: '${linked.name}', key: '${linked.primaryKey}', title: '${linked.title}', kind: '${valueKind(linked.columns[linked.title]!)}' }`
        : ''
      return `${column}: { kind: '${valueKind(collection.columns[column]!)}'${via} }`
    })
    .join(', ')} } as const`

const constants = (
  model: CollectionsModel,
  collection: CollectionModel
): string => {
  const prefix = upperSnake(collection.name)
  const { listColumns, readColumns, list } = collection
  return [
    `const ${prefix}_LIST_COLUMNS = ${JSON.stringify(plainColumns(collection, listColumns))} as const`,
    `const ${prefix}_LIST_KINDS = ${kinds(collection, listColumns)}`,
    `const ${prefix}_COLUMNS = ${JSON.stringify(plainColumns(collection, readColumns))} as const`,
    `const ${prefix}_KINDS = ${kinds(collection, readColumns)}`,
    ...(list.filter.length
      ? [`const ${prefix}_FILTER = ${filterColumns(collection)}`]
      : []),
    ...(list.sort.length
      ? [
          `const ${prefix}_SORT = ${sortSpec(model, collection)}`,
          `const ${prefix}_INITIAL_SORT = ${JSON.stringify(list.initialSort)} as const`,
        ]
      : []),
  ].join('\n')
}

const listSource = (collection: CollectionModel, alias: Alias): string => {
  const { name, label, list, primaryKey } = collection
  const prefix = upperSnake(name)
  const row = `z.infer<typeof ${rowType(name, 'ListRow')}>`
  const body = [
    `    const { limit, offset } = collectionPage(input)`,
    `    let query = kysely.selectFrom('${name}')`,
    ...(list.filter.length
      ? [
          `    query = collectionWhere(query, kysely, collectionFilterTree(input.filter, ${prefix}_FILTER), ${prefix}_FILTER)`,
        ]
      : []),
    ...(list.search.length
      ? [
          `    if (input.search) {
      const pattern = collectionSearchPattern(input.search)
      query = query.where((eb) =>
        eb.or([
${list.search
  .map(
    (column) =>
      `          sql<boolean>\`lower(\${sql.ref('${column}')}) like lower(\${pattern}) escape '!'\`,`
  )
  .join('\n')}
        ])
      )
    }`,
        ]
      : []),
    // Counted before the page is cut, over the same filter and search.
    `    const { total } = await query
      .select((eb) => eb.fn.countAll<string | number>().as('total'))
      .executeTakeFirstOrThrow()
    let ordered = query.select(${prefix}_LIST_COLUMNS)${timeSelects(collection, collection.listColumns)}`,
    ...(list.sort.length
      ? [
          `    for (const { column, direction } of input.sort ?? ${prefix}_INITIAL_SORT) {
      ordered = collectionSort(ordered, kysely, '${name}', column, direction, ${prefix}_SORT[column])
    }`,
        ]
      : []),
    // The key last, so rows that sort alike keep their place between pages.
    `    const rows = await ordered
      .orderBy('${primaryKey}', 'asc')
      .limit(limit + 1)
      .offset(offset)
      .execute()
${
  listedImages(collection).length
    ? `    const page = rows
      .slice(0, limit)
      .map((row) => toCollectionRow<${row}>(row, ${prefix}_LIST_KINDS))
    return {
      rows: page,
      nextCursor: rows.length > limit ? String(offset + limit) : null,
      totalCount: Number(total),
      previewUrls: await collectionRowPreviews(content, page, '${primaryKey}', [
${listedImages(collection)
  .map(
    (field) =>
      `        { name: '${field.name}', bucket: '${field.image.bucket}', prefix: '${imagePrefix(name, field.name)}', visibility: '${visibility(field)}' },`
  )
  .join('\n')}
      ]),
    }`
    : `    return {
      rows: rows
        .slice(0, limit)
        .map((row) => toCollectionRow<${row}>(row, ${prefix}_LIST_KINDS)),
      nextCursor: rows.length > limit ? String(offset + limit) : null,
      totalCount: Number(total),
    }`
}`,
  ]
  const fn = listFunction(name)
  return `export const ${fn} = pikkuFunc({
  description: ${JSON.stringify(`collection: list ${label}`)},
  expose: true,
  readonly: true,
${guards(collection, 'read', alias)}
  input: ${schemaName(fn, 'Input')},
  output: ${schemaName(fn, 'Output')},
  func: async ({ kysely${listedImages(collection).length ? ', content' : ''} }, input) => {
${body.join('\n')}
  },
})`
}

/** The read of one record that follows a write, and answers a get. */
const selectRecord = (collection: CollectionModel, id: string) => {
  const { name, primaryKey } = collection
  return `await kysely
      .selectFrom('${name}')
      .select(${upperSnake(name)}_COLUMNS)${timeSelects(collection, collection.readColumns)}
      .where('${primaryKey}', '=', ${id})
      .executeTakeFirst()`
}

const answerRecord = (collection: CollectionModel) =>
  `    if (!row) throw new NotFoundError('There is no record with that id')
    return {
      row: toCollectionRow<z.infer<typeof ${rowType(collection.name, 'Record')}>>(row, ${upperSnake(collection.name)}_KINDS),
    }`

/** One column of an insert or an update, taken from the caller key by key. */
const assignment = (
  collection: CollectionModel,
  column: string,
  from: string
) =>
  collection.columns[column]!.family === 'timestamp'
    ? `${column}: collectionStoredDatetime(${from}.${column}),`
    : `${column}: ${from}.${column},`

const relationFields = (collection: CollectionModel) =>
  collection.fields.filter((field) => field.input === 'relation')

/** What a write checks of the relations and images it is given, before it. */
const fieldChecks = (
  model: CollectionsModel,
  collection: CollectionModel,
  from: 'values' | 'patch',
  alias: Alias
): string =>
  [
    ...relationFields(collection).map((field) => {
      const target = relationTarget(model, field.target!)
      const check = target.checks.read
      const args = [
        `'collections:${target.name}:read'`,
        check ? 'services' : '{ scopeService }',
        'session',
        ...(check ? [alias(check)] : []),
      ]
      return `    if (${from}.${field.name} != null) {
      await collectionMayLink(${args.join(', ')})
      collectionLinked(
        await kysely
          .selectFrom('${target.name}')
          .select('${target.primaryKey}')
          .where('${target.primaryKey}', '=', ${from}.${field.name})
          .executeTakeFirst(),
        '${field.name}'
      )
    }
`
    }),
    ...imageFields(collection).map(
      (field) =>
        `    await collectionUploaded(content, '${field.image.bucket}', ${from}.${field.name}, {
      maxBytes: ${field.image.maxBytes},
      extensions: ${JSON.stringify(imageExtensions(field.image.accept))},
      field: '${field.name}',
      visibility: '${visibility(field)}',
      prefix: '${imagePrefix(collection.name, field.name)}',
    })
`
    ),
  ].join('')

/** The signature of a create or an update, with the services its checks use. */
const writeSignature = (
  model: CollectionsModel,
  collection: CollectionModel,
  params: string
) => {
  const relations = relationFields(collection)
  const checked = relations.map((field) =>
    Boolean(relationTarget(model, field.target!).checks.read)
  )
  // A target's own read check may use any service, so the function takes all.
  const every = checked.includes(true)
  const services = [
    'kysely',
    'auditLog',
    // What a link to a target without a check of its own is asked with.
    ...(checked.includes(false) ? ['scopeService'] : []),
    ...(imageFields(collection).length ? ['content'] : []),
  ].join(', ')
  const wire = relations.length ? ', { session }' : ''
  return every
    ? {
        head: `async (services, ${params}${wire}) => {`,
        open: `    const { ${services} } = services\n`,
      }
    : { head: `async ({ ${services} }, ${params}${wire}) => {`, open: '' }
}

const mutation = (
  collection: CollectionModel,
  operation: 'create' | 'edit' | 'delete',
  fn: string,
  description: string,
  signature: { head: string; open: string },
  body: string,
  alias: Alias
) => `export const ${fn} = pikkuFunc({
  description: ${JSON.stringify(`collection: ${description} ${collection.label}`)},
  expose: true,
  audit: true,
${guards(collection, operation, alias)}
  input: ${schemaName(fn, 'Input')},
  output: ${schemaName(fn, 'Output')},
  func: ${signature.head}
${signature.open}${body}
  },
})`

/** The fields a write can name, as an array literal. */
const fieldNames = (collection: CollectionModel): string =>
  `[${collection.fields.map((field) => `'${field.name}'`).join(', ')}]`

const createSource = (
  model: CollectionsModel,
  collection: CollectionModel,
  alias: Alias,
  stampSource: string
): string => {
  const { name, primaryKey, columns, fields } = collection
  const keyed = isServerFilledKey(columns[primaryKey]!)
  const stamped = stampedColumns(collection, 'create')
  const values = [
    ...(keyed ? [`${primaryKey}: id,`] : []),
    ...fields.map((field) => assignment(collection, field.name, 'values')),
    ...stamped.map((column) => `${column}: stamp,`),
  ]
    .map((line) => `          ${line}`)
    .join('\n')
  const insert = `kysely
        .insertInto('${name}')
        .values({
${values}
        })`
  const stamp = stamped.length
    ? `    const stamp = ${stampSource}
`
    : ''
  const body = keyed
    ? `${stamp}    const id = crypto.randomUUID()
    await collectionWrite('create', () =>
      ${insert}
        .execute(),
      ${fieldNames(collection)}
    )`
    : `${stamp}    const { ${primaryKey}: id } = await collectionWrite('create', () =>
      ${insert}
        .returning('${primaryKey}')
        .executeTakeFirstOrThrow(),
      ${fieldNames(collection)}
    )`
  return mutation(
    collection,
    'create',
    createFunction(name),
    'create a record of',
    writeSignature(model, collection, '{ values }'),
    `${fieldChecks(model, collection, 'values', alias)}${body}
    await collectionAudit(auditLog, 'created', '${name}', id, Object.keys(values))
    const row = ${selectRecord(collection, 'id')}
${answerRecord(collection)}`,
    alias
  )
}

const imageColumns = (collection: CollectionModel) =>
  JSON.stringify(imageFields(collection).map((field) => field.name))

/** The pictures a record holds now, read before a change that may drop them. */
const previousImages = (collection: CollectionModel): string =>
  imageFields(collection).length
    ? `    const previous = await kysely
      .selectFrom('${collection.name}')
      .select(${imageColumns(collection)})
      .where('${collection.primaryKey}', '=', id)
      .executeTakeFirst()
`
    : ''

const imageFiles = (
  collection: CollectionModel,
  keys: (field: CollectionModelImageField) => string
) =>
  `[
${imageFields(collection)
  .map(
    (field) =>
      `      { bucket: '${field.image.bucket}', prefix: '${imagePrefix(collection.name, field.name)}', visibility: '${visibility(field)}', keys: await collectionUnused(kysely, '${collection.name}', '${field.name}', ${keys(field)}) },`
  )
  .join('\n')}
    ]`

/** After an update is written: the files it replaced or cleared. */
const dropReplaced = (collection: CollectionModel): string =>
  imageFields(collection).length
    ? `    await collectionDropFiles(auditLog, ${imageFiles(
        collection,
        (field) =>
          `patch.${field.name} !== undefined && patch.${field.name} !== previous?.${field.name} ? [previous?.${field.name}] : []`
      )})
`
    : ''

const updateSource = (
  model: CollectionsModel,
  collection: CollectionModel,
  alias: Alias,
  stamp: string
): string => {
  const { name, primaryKey, fields } = collection
  const version = stampedColumn(collection)
  const set = [
    ...fields.map((field) => assignment(collection, field.name, 'patch')),
    ...stampedColumns(collection, 'update').map(
      (column) => `${column}: ${stamp},`
    ),
  ]
    .map((line) => `        ${line}`)
    .join('\n')
  const read = version
    ? `    const current = await kysely
      .selectFrom('${name}')
      // As the database writes it, which is what the update compares again.
      .select(sql<string | null>\`cast(\${sql.ref('${version.name}')} as text)\`.as('storedVersion'))
      .where('${primaryKey}', '=', id)
      .executeTakeFirst()
    if (!current) throw new NotFoundError('There is no record with that id')
    if (
      expectedUpdatedAt !== undefined &&
      collectionStoredValue(current.storedVersion, '${valueKind(version)}') !== expectedUpdatedAt
    ) {
      throw new ConflictError('The record has changed since it was read')
    }
`
    : ''
  const unchanged = version
    ? `    if (expectedUpdatedAt !== undefined) {
      // In the update itself, so a write between the two cannot be lost.
      query = query.where(
        sql<string | null>\`cast(\${sql.ref('${version.name}')} as text)\`,
        current.storedVersion === null ? 'is' : '=',
        current.storedVersion
      )
    }
`
    : ''
  return mutation(
    collection,
    'edit',
    updateFunction(name),
    'change a record of',
    writeSignature(
      model,
      collection,
      version ? '{ id, patch, expectedUpdatedAt }' : '{ id, patch }'
    ),
    `    const changed = collectionChanged(patch)
${fieldChecks(model, collection, 'patch', alias)}${previousImages(collection)}${read}    let query = kysely
      .updateTable('${name}')
      .set({
${set}
      })
      .where('${primaryKey}', '=', id)
${unchanged}    const { numUpdatedRows } = await collectionWrite('update', () =>
      query.executeTakeFirstOrThrow(),
      ${fieldNames(collection)}
    )
    if (!numUpdatedRows) {
${
  version
    ? `      if (expectedUpdatedAt !== undefined) {
        throw new ConflictError('The record has changed since it was read')
      }
`
    : ''
}      throw new NotFoundError('There is no record with that id')
    }
${dropReplaced(collection)}    await collectionAudit(auditLog, 'updated', '${name}', id, changed)
    const row = ${selectRecord(collection, 'id')}
${answerRecord(collection)}`,
    alias
  )
}

const linkSources = (
  model: CollectionsModel,
  collection: CollectionModel,
  alias: Alias
) =>
  `[
${collection.linkedFrom
  .map((link) => {
    const other = link.collection
      ? model.collections.find((c) => c.name === link.collection)
      : undefined
    const check = other?.checks.read
    const own =
      link.table === collection.name
        ? `, primaryKey: '${collection.primaryKey}'`
        : ''
    return `  { table: '${link.table}', column: '${link.column}', collection: ${other ? `'${other.name}'` : 'null'}, label: ${other ? JSON.stringify(other.label) : 'null'}${check ? `, check: ${alias(check)}` : ''}${own} },`
  })
  .join('\n')}
]`

const linksSource = (
  model: CollectionsModel,
  collection: CollectionModel,
  alias: Alias
): string => {
  const { name, label } = collection
  const fn = linksFunction(name)
  return `const ${upperSnake(name)}_LINKS: CollectionLinkSource[] = ${linkSources(model, collection, alias)}

export const ${fn} = pikkuFunc({
  description: ${JSON.stringify(`collection: what still points at a record of ${label}`)},
  expose: true,
  readonly: true,
${guards(collection, 'read', alias)}
  input: ${schemaName(fn, 'Input')},
  output: ${schemaName(fn, 'Output')},
  func: async (services, { id }, { session }) => ({
    linked: await collectionLinks(services.kysely, services, session, id, ${upperSnake(name)}_LINKS, true),
  }),
})`
}

const deleteSource = (collection: CollectionModel, alias: Alias): string => {
  const { name, primaryKey } = collection
  const linked = collection.linkedFrom.length > 0
  const images = imageFields(collection).length > 0
  const links = `collectionLinks(kysely, services, session, id, ${upperSnake(name)}_LINKS)`
  const remove = `kysely
        .deleteFrom('${name}')
        .where('${primaryKey}', '=', id)
        .executeTakeFirstOrThrow()`
  const body = linked
    ? `    collectionRefuseLinked(await ${links})
${previousImages(collection)}    let numDeletedRows
    try {
      ;({ numDeletedRows } = await collectionWrite('delete', () =>
        ${remove}
      ))
    } catch (error) {
      // A record added after the check above still stops the delete.
      if (error instanceof ConflictError) collectionRefuseLinked(await ${links})
      throw error
    }`
    : `${previousImages(collection)}    const { numDeletedRows } = await collectionWrite('delete', () =>
      ${remove}
    )`
  return mutation(
    collection,
    'delete',
    deleteFunction(name),
    'delete a record of',
    linked || images
      ? {
          head: 'async (services, { id }, { session }) => {',
          open: `    const { kysely, auditLog } = services\n`,
        }
      : { head: 'async ({ kysely, auditLog }, { id }) => {', open: '' },
    `${body}
    if (!numDeletedRows) {
      throw new NotFoundError('There is no record with that id')
    }
${
  images
    ? `    await collectionDropFiles(auditLog, ${imageFiles(collection, (field) => `[previous?.${field.name}]`)})
`
    : ''
}    await collectionAudit(auditLog, 'deleted', '${name}', id)
    return { removed: true }`,
    alias
  )
}

const getSource = (collection: CollectionModel, alias: Alias): string => {
  const { name, label } = collection
  const fn = getFunction(name)
  const images = imageFields(collection)
  const answer = images.length
    ? `    if (!row) throw new NotFoundError('There is no record with that id')
    const record = toCollectionRow<z.infer<typeof ${rowType(name, 'Record')}>>(row, ${upperSnake(name)}_KINDS)
    return {
      row: record,
      previewUrls: {
${images
  .map(
    (field) =>
      `        ${field.name}: await collectionPreviewUrl(content, '${field.image.bucket}', '${imagePrefix(name, field.name)}', record.${field.name}, '${visibility(field)}'),`
  )
  .join('\n')}
      },
    }`
    : answerRecord(collection)
  return `export const ${fn} = pikkuFunc({
  description: ${JSON.stringify(`collection: one record of ${label}`)},
  expose: true,
  readonly: true,
${guards(collection, 'read', alias)}
  input: ${schemaName(fn, 'Input')},
  output: ${schemaName(fn, 'Output')},
  func: async ({ kysely${images.length ? ', content' : ''} }, { id }) => {
    const row = ${selectRecord(collection, 'id')}
${answer}
  },
})`
}

/**
 * The upload function of an image field. Which grant it needs depends on its
 * input, so a permission reads it, from the stored grants and never from the
 * session's own list.
 */
const uploadSource = (
  collection: CollectionModel,
  field: CollectionModelImageField,
  alias: Alias
): string => {
  const { name, label, checks } = collection
  const fn = uploadFunction(name, field.name)
  const image = field.image
  const permission = `may${pascal(fn)}`
  const operations = (['create', 'edit'] as const).filter((operation) =>
    operation === 'create' ? collection.create : collection.edit
  )
  const operationType = operations.map((o) => `'${o}'`).join(' | ')
  const appChecks = operations.flatMap((operation) =>
    checks[operation] ? [`${operation}: ${alias(checks[operation]!)}`] : []
  )
  const source = `const ${permission} = pikkuPermission(
  async ({ scopeService }, data: { for: ${operationType} }, { session }) =>
    collectionHolds(['collections:${name}:read', \`collections:${name}:\${data.for}\`], { scopeService }, session)
)`
  // The app's check of that operation is asked in the body, which takes every
  // service for it: a permission has to name the services it uses.
  const body = appChecks.length
    ? {
        head: 'async (services, { for: operation, contentType, byteLength }, { session }) => {',
        open: `    await collectionMustPass({ ${appChecks.join(', ')} }, operation, services, session)
    const { content } = services
`,
      }
    : {
        head: 'async ({ content }, { contentType, byteLength }) => {',
        open: '',
      }
  const group = [permission, ...(checks.read ? [alias(checks.read)] : [])].join(
    ', '
  )
  return `${source}

export const ${fn} = pikkuFunc({
  description: ${JSON.stringify(`collection: a URL to upload ${field.label} of ${label} to`)},
  expose: true,
  scopes: ['collections:${name}:read'],
  permissions: { collections: [${group}] },
  input: ${schemaName(fn, 'Input')},
  output: ${schemaName(fn, 'Output')},
  func: ${body.head}
${body.open}    const upload = await collectionContent(content).getUploadURL({
      bucket: '${image.bucket}',
      fileKey: collectionImageKey('${imagePrefix(name, field.name)}', ${JSON.stringify(imageExtensions(image.accept))}, contentType),
      contentType,
      size: byteLength,
      visibility: '${visibility(field)}',
    })
    return {
      uploadUrl: upload.uploadUrl,
      fileKey: upload.fileKey,
      uploadMethod: upload.uploadMethod,
      uploadHeaders: upload.uploadHeaders,
    }
  },
})`
}

/** The records a relation can point at, as ids and titles. */
const optionsSource = (
  model: CollectionsModel,
  collection: CollectionModel,
  field: CollectionModelField,
  alias: Alias
): string => {
  const target = relationTarget(model, field.target!)
  const fn = optionsFunction(collection.name, field.name)
  const { primaryKey, title } = target
  const scopes = [...new Set([collection.name, target.name])].map(
    (name) => `'collections:${name}:read'`
  )
  const checks = [
    ...new Set(
      [collection, target].flatMap((c) =>
        c.checks.read ? [alias(c.checks.read)] : []
      )
    ),
  ]
  const id =
    valueKind(target.columns[primaryKey]!) === 'number'
      ? `Number(row.${primaryKey})`
      : `row.${primaryKey}`
  return `export const ${fn} = pikkuFunc({
  description: ${JSON.stringify(
    collection.readRelations.includes(field)
      ? `collection: titles of ${target.label} shown as ${field.label} of ${collection.label}`
      : `collection: ${target.label} to choose as ${field.label} of ${collection.label}`
  )},
  expose: true,
  readonly: true,
  scopes: [${scopes.join(', ')}],
${checks.length ? `  permissions: { collections: [${checks.join(', ')}] },\n` : ''}  input: ${schemaName(fn, 'Input')},
  output: ${schemaName(fn, 'Output')},
  func: async ({ kysely }, { search, ids, limit }) => {
    let query = kysely
      .selectFrom('${target.name}')
      .select('${primaryKey}')
      .select(collectionText('${title}'))
    if (ids) query = query.where('${primaryKey}', 'in', ids)
    if (search) {
      const pattern = collectionSearchPattern(search)
      query = query.where(
        sql<boolean>\`lower(cast(\${sql.ref('${title}')} as text)) like lower(\${pattern}) escape '!'\`
      )
    }
    const rows = await query
      .orderBy(sql.ref('${title}'), 'asc')
      .orderBy('${primaryKey}', 'asc')
      .limit(limit ?? (ids ? 100 : 20))
      .execute()
    return {
      rows: rows.map((row) => ({
        id: ${id},
        label: row.collectionText${pascal(title)},
      })),
    }
  },
})`
}

const describeSource = (model: CollectionsModel, alias: Alias): string => {
  const descriptions = describeCollectionsModel(model)
  const entries = model.collections.map((collection, index) => {
    const checks = [
      'read',
      ...OPERATIONS,
      ...collection.actions.map((action) => action.name),
    ].flatMap((op) =>
      collection.checks[op] ? [`${op}: ${alias(collection.checks[op]!)}`] : []
    )
    return `  {
    description: ${JSON.stringify(descriptions[index], null, 2).replace(/\n/g, '\n    ')},
    checks: { ${checks.join(', ')} },
  },`
  })
  // A group each, and any one group is enough. The app's read check sits in the
  // group itself, where the inspector sees which services it needs.
  const groups = model.collections.map((collection) => {
    const group = [
      holder(collection.name, 'read'),
      ...(collection.checks.read ? [alias(collection.checks.read)] : []),
    ]
    return `    ${collection.name}: [${group.join(', ')}],`
  })
  return `const COLLECTION_COLLECTIONS: CollectionDescribedCollection[] = [
${entries.join('\n')}
]

export const ${DESCRIBE_FUNCTION} = pikkuFunc({
  description: 'collection: the collections this caller may use, and how to show them',
  expose: true,
  readonly: true,
  permissions: {
${groups.join('\n')}
  },
  input: DescribeCollectionInput,
  output: DescribeCollectionOutput,
  func: async (services, _data, { session }) =>
    collectionDescribe(COLLECTION_COLLECTIONS, services, session),
})`
}

/** The grants each write and action of a collection reads again. */
const writeHolds = (collection: CollectionModel) => [
  holds(collection.name, 'read'),
  ...(['create', 'edit', 'delete'] as const)
    .filter((operation) => collection[operation])
    .map((operation) => holds(collection.name, operation)),
  ...collection.actions.map((action) => holds(collection.name, action.name)),
]

/** What a collection gets besides `describeCollections`. */
const collectionSource = (
  model: CollectionsModel,
  collection: CollectionModel,
  alias: Alias,
  stamp: string
): string =>
  [
    constants(model, collection),
    ...writeHolds(collection),
    listSource(collection, alias),
    getSource(collection, alias),
    ...(collection.linkedFrom.length > 0
      ? [linksSource(model, collection, alias)]
      : []),
    ...(collection.create
      ? [createSource(model, collection, alias, stamp)]
      : []),
    ...(collection.edit ? [updateSource(model, collection, alias, stamp)] : []),
    ...(collection.delete ? [deleteSource(collection, alias)] : []),
    ...(collection.create || collection.edit
      ? imageFields(collection).map((field) =>
          uploadSource(collection, field, alias)
        )
      : []),
    ...optionsFields(collection).map((field) =>
      optionsSource(model, collection, field, alias)
    ),
  ].join('\n\n')

const imports = (names: string[], from: string, source: string, type = '') => {
  const used = names.filter((name) => new RegExp(`\\b${name}\\b`).test(source))
  return used.length
    ? `import ${type}{ ${used.join(', ')} } from '${from}'\n`
    : ''
}

export const serializeCollectionFunctions = (
  model: CollectionsModel,
  paths: CollectionImportPaths,
  schemaNames: string[]
): string => {
  const { lines, alias } = checkImports(model, paths)
  const packages = [
    ...new Set(model.collections.flatMap((c) => c.from?.package ?? [])),
  ]
  const source = [
    ...model.collections.map((c) =>
      c.from
        ? addonCollectionSource(
            c,
            `addonCollection${packages.indexOf(c.from.package)}`,
            writeHolds(c),
            alias
          )
        : collectionSource(model, c, alias, paths.stamp)
    ),
    describeSource(model, alias),
  ].join('\n\n')
  return [
    imports(['sql'], 'kysely', source),
    imports(['z'], 'zod', source, 'type '),
    imports(['pikkuFunc'], paths.functionLeaf, source),
    imports(['pikkuAuth', 'pikkuPermission'], paths.authLeaf, source),
    imports(
      [
        'ConflictError',
        'ForbiddenError',
        'NotFoundError',
        'UnprocessableContentError',
      ],
      paths.errorLeaf,
      source
    ),
    imports(
      [
        'collectionAddonHandlers',
        'collectionAudit',
        'collectionAuditAction',
        'collectionBasicFilterTree',
        'collectionChanged',
        'collectionContent',
        'collectionDropFiles',
        'collectionDatetime',
        'collectionDescribe',
        'collectionFilterTree',
        'collectionHolds',
        'collectionImageKey',
        'collectionLinked',
        'collectionMayLink',
        'collectionMustPass',
        'collectionPage',
        'collectionPick',
        'collectionLinks',
        'collectionPreviewUrl',
        'collectionRefuseLinked',
        'collectionRowPreviews',
        'collectionUnused',
        'collectionRecord',
        'collectionSearchPattern',
        'collectionSort',
        'collectionStoredDatetime',
        'collectionStoredValue',
        'collectionText',
        'collectionUploaded',
        'collectionWhere',
        'collectionWrite',
        'toCollectionRow',
      ],
      paths.runtime,
      source
    ),
    imports(
      ['CollectionDescribedCollection', 'CollectionLinkSource'],
      paths.runtime,
      source,
      'type '
    ),
    imports(schemaNames, paths.schemas, source),
    ...lines.map((line) => `${line}\n`),
    ...packages.map(
      (name, index) =>
        `import { collectionHandlers as addonCollection${index} } from '${name}/collections'\n`
    ),
    `\n${source}\n`,
  ].join('')
}
