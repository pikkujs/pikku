/**
 * The zod of every generated function. It is a file of its own that imports no
 * `#pikku` leaf: the CLI loads it to build the JSON schemas, which is what a
 * request is validated against.
 */
import type {
  CollectionsModel,
  CollectionModel,
} from './collection-model.types.js'
import {
  filterOperators,
  idSchema,
  imageKeySchema,
  NO_NUL,
  searchSchema,
  operandSchema,
  outputSchema,
  rowValueSchema,
  valueSchema,
} from './collection-columns.js'
import {
  columnInput,
  imageFields,
  relationTarget,
  stampedColumn,
} from './build-collection-model.js'
import { DESCRIBE_SCHEMA } from './serialize-collection-describe-schema.js'
import {
  actionFunction,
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

export const schemaName = (functionName: string, side: 'Input' | 'Output') =>
  `${pascal(functionName)}${side}`

export const rowType = (collection: string, kind: 'ListRow' | 'Record') =>
  `Collection${pascal(collection)}${kind}`

const object = (entries: string[], strict = true) =>
  `z.${strict ? 'strictObject' : 'object'}({\n${entries.map((e) => `  ${e},`).join('\n')}\n})`

const rowSchema = (
  collection: CollectionModel,
  columns: string[],
  extra: string[] = []
) =>
  object(
    [
      ...columns.map(
        (column) => `${column}: ${rowValueSchema(collection.columns[column]!)}`
      ),
      ...extra,
    ],
    false
  )

/**
 * The filter of a list: the conditions on the collection's own columns, in
 * groups of `and`, `or` and `not`. It refers to itself, so it is written with
 * getters and an explicit type, and carries an `id`: that is what lets the
 * JSON schema `$ref` it and the generated client type name it, rather than
 * unroll it to a fixed depth.
 */
const filterSchema = (collection: CollectionModel, name: string): string => {
  const columns = collection.list.filter.map((column) => {
    const operand = operandSchema(collection.columns[column]!)
    const operators = filterOperators(
      collection.columns[column]!,
      columnInput(collection, column),
      collection.basicFilters
    ).map((operator) => {
      switch (operator) {
        case 'in':
        case 'notIn':
          return `${operator}: z.array(${operand}).min(1).max(100).optional()`
        case 'between':
          return `between: z.tuple([${operand}, ${operand}]).optional()`
        case 'contains':
        case 'startsWith':
          return `${operator}: ${searchSchema}.optional()`
        case 'isEmpty':
          return `isEmpty: z.boolean().optional()`
        default:
          return `${operator}: ${operand}.optional()`
      }
    })
    return `  ${column}: z.strictObject({ ${operators.join(', ')} }).optional(),`
  })
  const group = (key: 'and' | 'or') =>
    `z.strictObject({ get ${key}() { return z.array(${name}).min(1).max(20) } })`
  return `type ${name}Leaf = z.infer<typeof ${name}Leaf>
type ${name} = ${name}Leaf | { and: ${name}[] } | { or: ${name}[] } | { not: ${name} }
const ${name}Leaf = z.strictObject({
${columns.join('\n')}
})
const ${name}: z.ZodType<${name}> = z
  .union([
    ${name}Leaf,
    ${group('and')},
    ${group('or')},
    z.strictObject({ get not() { return ${name} } }),
  ])
  .meta({ id: '${name}' })`
}

/** The image fields a list row carries a key of, so it can carry a picture. */
export const listedImages = (collection: CollectionModel) =>
  imageFields(collection).filter((field) =>
    collection.listColumns.includes(field.name)
  )

const linksSchemas = (collection: CollectionModel): string[] =>
  collection.linkedFrom.length > 0
    ? [
        `export const ${schemaName(linksFunction(collection.name), 'Input')} = ${object([`id: ${idSchema(collection.columns[collection.primaryKey]!)}`])}`,
        `export const ${schemaName(linksFunction(collection.name), 'Output')} = ${object(
          [
            `linked: z.array(${object(
              [
                `collection: z.string().nullable()`,
                `label: z.string().nullable()`,
                `field: z.string()`,
                `count: z.number()`,
              ],
              false
            )})`,
          ],
          false
        )}`,
      ]
    : []

const listSchemas = (collection: CollectionModel): string[] => {
  const { name, list, listColumns } = collection
  const filter = `Collection${pascal(name)}Filter`
  const input = [
    `cursor: z.string().regex(/^(0|[1-9]\\d{0,8})$/).optional()`,
    `limit: z.number().int().min(1).max(100).optional()`,
    ...(list.filter.length ? [`filter: ${filter}.optional()`] : []),
    ...(list.sort.length
      ? [
          `sort: z.array(z.strictObject({ column: z.enum(${JSON.stringify(list.sort)}), direction: z.enum(['asc', 'desc']) })).max(2).optional()`,
        ]
      : []),
    ...(list.search.length ? [`search: ${searchSchema}.optional()`] : []),
  ]
  return [
    `export const ${rowType(name, 'ListRow')} = ${rowSchema(collection, listColumns)}`,
    ...(list.filter.length ? [filterSchema(collection, filter)] : []),
    `export const ${schemaName(listFunction(name), 'Input')} = ${object(input)}`,
    `export const ${schemaName(listFunction(name), 'Output')} = ${object(
      [
        `rows: z.array(${rowType(name, 'ListRow')})`,
        `nextCursor: z.string().nullable()`,
        ...(listedImages(collection).length
          ? [
              `previewUrls: z.record(z.string(), z.record(z.string(), z.string().nullable()))`,
            ]
          : []),
        // An addon's handlers answer a page and whether more follow.
        `totalCount: z.number().int()${collection.basicFilters ? '.optional()' : ''}`,
      ],
      false
    )}`,
  ]
}

/** The schemas of the upload and options functions a collection's fields have. */
const fieldFunctionSchemas = (
  model: CollectionsModel,
  collection: CollectionModel
): string[] => {
  const pair = (fn: string, input: string[], output: string[]) => [
    `export const ${schemaName(fn, 'Input')} = ${object(input)}`,
    `export const ${schemaName(fn, 'Output')} = ${object(output, false)}`,
  ]
  const operations = [
    ...(collection.create ? ['create'] : []),
    ...(collection.edit ? ['edit'] : []),
  ]
  const uploads = operations.length
    ? imageFields(collection).flatMap((field) =>
        pair(
          uploadFunction(collection.name, field.name),
          [
            `for: z.enum(${JSON.stringify(operations)})`,
            `contentType: z.enum(${JSON.stringify(field.image.accept)})`,
            `byteLength: z.number().int().min(1).max(${field.image.maxBytes})`,
          ],
          [
            `uploadUrl: z.string()`,
            `fileKey: z.string()`,
            `uploadMethod: z.enum(['PUT', 'POST']).optional()`,
            `uploadHeaders: z.record(z.string(), z.string()).optional()`,
          ]
        )
      )
    : []
  const options = optionsFields(collection).flatMap((field) => {
    const target = relationTarget(model, field.target!)
    const key = target.columns[target.primaryKey]!
    return pair(
      optionsFunction(collection.name, field.name),
      [
        `search: ${searchSchema}.optional()`,
        `ids: z.array(${idSchema(key)}).min(1).max(100).optional()`,
        `limit: z.number().int().min(1).max(100).optional()`,
      ],
      [
        `rows: z.array(${object([`id: ${outputSchema(key)}`, `label: z.string().nullable()`], false)})`,
      ]
    )
  })
  return [...uploads, ...options]
}

const getSchemas = (collection: CollectionModel): string[] => {
  const { name, primaryKey, columns, readColumns } = collection
  return [
    `export const ${rowType(name, 'Record')} = ${rowSchema(collection, readColumns, collection.tags ? ['tags: z.array(z.string())'] : [])}`,
    `export const ${schemaName(getFunction(name), 'Input')} = ${object([
      `id: ${idSchema(columns[primaryKey]!)}`,
    ])}`,
    `export const ${schemaName(getFunction(name), 'Output')} = ${object(
      [
        `row: ${rowType(name, 'Record')}`,
        ...(imageFields(collection).length
          ? [
              `previewUrls: ${object(
                imageFields(collection).map(
                  (field) => `${field.name}: z.string().nullable()`
                ),
                false
              )}`,
            ]
          : []),
      ],
      false
    )}`,
  ]
}

/**
 * One editable field as a caller sends it. A create must name what nothing else
 * fills; a patch names only what it changes.
 */
const fieldSchema = (
  collection: CollectionModel,
  name: string,
  operation: 'create' | 'update'
): string => {
  if (name === 'tags' && collection.tags) {
    const { maxItems, maxLength } = collection.tags
    return `tags: z.array(z.string().min(1).max(${maxLength})${NO_NUL}).max(${maxItems}).optional()`
  }
  const column = collection.columns[name]!
  const field = collection.fields.find((f) => f.name === name)!
  const value = field.image
    ? imageKeySchema(collection.name, name, field.image.accept)
    : valueSchema(column)
  const nullable = column.nullable ? '.nullable()' : ''
  const optional =
    operation === 'update' || column.nullable || column.hasDefault
      ? '.optional()'
      : ''
  return `${name}: ${value}${nullable}${optional}`
}

const valuesSchema = (
  collection: CollectionModel,
  operation: 'create' | 'update'
) =>
  object(
    collection.fields.map((field) =>
      fieldSchema(collection, field.name, operation)
    )
  )

/** An action takes a record's id and, each optional, the columns it names. */
const actionSchemas = (collection: CollectionModel): string[] => {
  const { name, primaryKey, columns } = collection
  return collection.actions.flatMap((action) => {
    const fn = actionFunction(name, action.name)
    const taken = action.input.map((column) => {
      const nullable = columns[column]!.nullable ? '.nullable()' : ''
      return `${column}: ${valueSchema(columns[column]!)}${nullable}.optional()`
    })
    return [
      `export const ${schemaName(fn, 'Input')} = ${object([
        `id: ${idSchema(columns[primaryKey]!)}`,
        ...(taken.length ? [`input: ${object(taken)}.optional()`] : []),
      ])}`,
      `export const ${schemaName(fn, 'Output')} = ${object([`row: ${rowType(name, 'Record')}`], false)}`,
    ]
  })
}

const writeSchemas = (collection: CollectionModel): string[] => {
  const { name, primaryKey, columns } = collection
  const id = `id: ${idSchema(columns[primaryKey]!)}`
  const record = object([`row: ${rowType(name, 'Record')}`], false)
  const pair = (fn: string, input: string[], output: string) => [
    `export const ${schemaName(fn, 'Input')} = ${object(input)}`,
    `export const ${schemaName(fn, 'Output')} = ${output}`,
  ]
  return [
    ...(collection.create
      ? pair(
          createFunction(name),
          [`values: ${valuesSchema(collection, 'create')}`],
          record
        )
      : []),
    ...(collection.edit
      ? pair(
          updateFunction(name),
          [
            id,
            `patch: ${valuesSchema(collection, 'update')}`,
            ...(stampedColumn(collection)
              ? [`expectedUpdatedAt: z.string().max(64).optional()`]
              : []),
          ],
          record
        )
      : []),
    ...(collection.delete
      ? pair(
          deleteFunction(name),
          [id],
          object([`removed: z.boolean()`], false)
        )
      : []),
  ]
}

export const serializeCollectionSchemas = (model: CollectionsModel): string =>
  `import { z } from 'zod'

${DESCRIBE_SCHEMA}

${model.collections
  .flatMap((collection) => [
    ...listSchemas(collection),
    ...getSchemas(collection),
    ...linksSchemas(collection),
    ...writeSchemas(collection),
    ...actionSchemas(collection),
    ...fieldFunctionSchemas(model, collection),
  ])
  .join('\n\n')}
`
