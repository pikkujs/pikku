/**
 * What the generators agree a column is: the shape its value has on the wire,
 * and the zod each input accepts.
 */
import { ZOD_FORMATS, type ZodFormat } from '../../db/zod-codegen.js'
import type {
  CollectionImageType,
  CollectionInputKind,
} from '@pikku/core/collections'
import type { CollectionColumn } from './collection-model.types.js'

/** The shape a value has in a request or a response, whatever the engine stores. */
export type CollectionValueKind = 'string' | 'number' | 'boolean' | 'datetime'

export const valueKind = (column: CollectionColumn): CollectionValueKind => {
  if (column.family === 'boolean' || column.kind === 'bool') return 'boolean'
  if (column.family === 'timestamp' || column.kind === 'date') return 'datetime'
  return ['integer', 'bigint', 'real'].includes(column.family)
    ? 'number'
    : 'string'
}

/** What a response carries in a column. */
export const outputSchema = (column: CollectionColumn): string => {
  const kind = valueKind(column)
  const base =
    kind === 'number'
      ? 'z.number()'
      : kind === 'boolean'
        ? 'z.boolean()'
        : 'z.string()'
  return column.nullable ? `${base}.nullable()` : base
}

// Postgres answers a value that does not fit the column's type with a server
// error, so each one is refused here, as any other bad input.
const DATETIME =
  '/^\\d{4}-\\d{2}-\\d{2}([T ]\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}(:?\\d{2})?)?)?$/'
const DATE = '/^\\d{4}-\\d{2}-\\d{2}$/'
const UUID =
  '/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/'

const INTEGER = 'z.number().int().min(-2147483648).max(2147483647)'
const BIGINT =
  'z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)'
// Postgres stores no NUL character in text.
export const NO_NUL = '.regex(/^[^\\x00]*$/)'
// zod's url takes any scheme, and a `javascript:` link runs when it is clicked.
const WEB_URL = '.regex(/^[Hh][Tt][Tt][Pp][Ss]?:\\/\\//)'

/** A value a caller compares a column with. */
export const operandSchema = (column: CollectionColumn): string => {
  if (column.enum) return `z.enum(${JSON.stringify(column.enum)})`
  const kind = valueKind(column)
  if (kind === 'boolean') return 'z.boolean()'
  if (kind === 'datetime') return `z.string().regex(${DATETIME})`
  if (column.format === 'isoDate') return `z.string().regex(${DATE})`
  if (column.family === 'uuid') return `z.string().regex(${UUID})`
  if (column.family === 'integer') return INTEGER
  if (column.family === 'bigint') return BIGINT
  if (kind === 'number') return 'z.number()'
  return `z.string().max(1000)${NO_NUL}`
}

const RANGES: Partial<Record<CollectionColumn['family'], [number, number]>> = {
  integer: [-2147483648, 2147483647],
  bigint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
}

const numberSchema = (column: CollectionColumn): string => {
  const range = RANGES[column.family]
  const low = Math.max(range?.[0] ?? -Infinity, column.min ?? -Infinity)
  const high = Math.min(range?.[1] ?? Infinity, column.max ?? Infinity)
  return [
    'z.number()',
    range ? '.int()' : '',
    Number.isFinite(low) ? `.min(${low})` : '',
    Number.isFinite(high) ? `.max(${high})` : '',
  ].join('')
}

// A pattern or a format says itself what the text is; a minimum of 0 allows the empty.
const isRequiredText = (column: CollectionColumn, format: string | undefined) =>
  (column.minLength ?? 1) >= 1 &&
  column.pattern === undefined &&
  !format &&
  !column.nullable &&
  !column.hasDefault

// One pattern, as a schema keeps one: no NUL character, and not only spaces.
const NOT_BLANK = '.regex(/^(?=[^\\x00]*$)[\\s\\S]*\\S[\\s\\S]*$/)'

const stringSchema = (column: CollectionColumn): string => {
  const format = column.format as ZodFormat | undefined
  return [
    format && Object.hasOwn(ZOD_FORMATS, format)
      ? ZOD_FORMATS[format]
      : 'z.string()',
    format === 'url' ? WEB_URL : '',
    column.minLength !== undefined ? `.min(${column.minLength})` : '',
    // A required text is something: neither empty nor only spaces.
    isRequiredText(column, format) && column.minLength === undefined
      ? '.min(1)'
      : '',
    column.maxLength !== undefined ? `.max(${column.maxLength})` : '',
    column.pattern !== undefined
      ? `.regex(new RegExp(${JSON.stringify(column.pattern)}))`
      : '',
    isRequiredText(column, format) ? NOT_BLANK : NO_NUL,
  ].join('')
}

/** A value a caller stores in a column, `null` aside. */
export const valueSchema = (column: CollectionColumn): string => {
  if (column.enum) return `z.enum(${JSON.stringify(column.enum)})`
  const kind = valueKind(column)
  if (kind === 'boolean') return 'z.boolean()'
  if (kind === 'datetime') return `z.string().regex(${DATETIME})`
  if (column.format === 'isoDatetime') return `z.string().regex(${DATETIME})`
  if (kind === 'number') return numberSchema(column)
  if (column.family === 'uuid') return `z.string().regex(${UUID})`
  return stringSchema(column)
}

/** What a list filter may compare a column with, in the order a description names them. */
export const FILTER_OPERATORS = [
  'equals',
  'not',
  'in',
  'notIn',
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
  'contains',
  'startsWith',
  'isEmpty',
] as const

const NO_BEHAVIOUR: CollectionInputKind[] = ['longtext', 'richtext', 'image']

/** Whether an input kind is a column no order means anything for. */
export const unordered = (input: CollectionInputKind): boolean =>
  NO_BEHAVIOUR.includes(input)

/**
 * The filter operators that mean something for a column, given the input kind
 * a screen shows it with. `basic` is the set an addon's handlers were written
 * for.
 */
export const filterOperators = (
  column: CollectionColumn,
  input: CollectionInputKind = 'text',
  basic = false
): string[] => {
  const kind = valueKind(column)
  if (basic) {
    if (kind === 'boolean') return ['equals']
    const ordered =
      !column.enum &&
      (kind === 'number' || kind === 'datetime' || column.format === 'isoDate')
    return ['equals', 'in', ...(ordered ? ['gt', 'gte', 'lt', 'lte'] : [])]
  }
  if (unordered(input)) return ['isEmpty']
  const empty = column.primaryKey ? [] : ['isEmpty']
  if (kind === 'boolean') return ['equals', 'not', ...empty]
  const ordered =
    !column.enum &&
    !column.references &&
    (kind === 'number' || kind === 'datetime' || column.format === 'isoDate')
  if (ordered) {
    return [
      'equals',
      'not',
      'in',
      'notIn',
      'gt',
      'gte',
      'lt',
      'lte',
      'between',
      ...empty,
    ]
  }
  const text =
    column.family === 'text' &&
    !column.enum &&
    !column.references &&
    !column.primaryKey
  const startsWith =
    text && column.format !== 'email' && column.format !== 'url'
  return [
    'equals',
    'not',
    'in',
    'notIn',
    ...(text ? ['contains'] : []),
    ...(startsWith ? ['startsWith'] : []),
    ...empty,
  ]
}

const IMAGE_EXTENSIONS: Record<CollectionImageType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
}

/** Where the files of an image field are stored in its bucket. */
export const imagePrefix = (collection: string, field: string) =>
  `collections/${collection}/${field}/`

export const imageExtensions = (accept: CollectionImageType[]) =>
  Object.fromEntries(accept.map((type) => [type, IMAGE_EXTENSIONS[type]]))

/** A key the upload function of this field could have built, and no other. */
export const imageKeySchema = (
  collection: string,
  field: string,
  accept: CollectionImageType[]
): string => {
  const prefix = imagePrefix(collection, field).replaceAll('/', '\\/')
  const extensions = Object.values(imageExtensions(accept)).join('|')
  return `z.string().regex(/^${prefix}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(${extensions})$/)`
}

export const searchSchema = `z.string().max(200)${NO_NUL}`

/** A record's id as a caller sends it. */
export const idSchema = (column: CollectionColumn): string => {
  if (column.family === 'uuid') return `z.string().regex(${UUID})`
  if (column.family === 'integer') return INTEGER
  if (column.family === 'bigint') return BIGINT
  return `z.string().min(1).max(${column.maxLength ?? 255})${NO_NUL}`
}
