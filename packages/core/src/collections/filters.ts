/**
 * What a list request may do, apart from any database: the filter operators, a
 * filter checked and normalised into conditions, the defaults a collection's
 * list gets, and the page a request asks for. The SQL for these is in `./sql.js`,
 * so that importing the collections entry never loads Kysely.
 *
 * The errors thrown here are core's own. The `#pikku/error` leaf of a project
 * re-exports `@pikku/core/errors` as it is, so they are the project's classes.
 */
import { UnprocessableContentError } from '../errors/errors.js'
import type { CollectionInputKind, CollectionListCondition } from './index.js'

/** The shape a value has in a request or a response, whatever the engine stores. */
export type CollectionValueKind = 'string' | 'number' | 'boolean' | 'datetime'

/** What a list filter may compare a column with, in the order a description names them. */
export const COLLECTION_FILTER_OPERATORS = [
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

/**
 * A date and time in the one form it is stored and compared in. One that names
 * no zone is UTC, whatever zone the server runs in, and a day that does not
 * exist is refused instead of rolling into the next month.
 */
export const collectionDatetime = (value: string): string => {
  const [, day = '', clock = '', zone = ''] =
    /^([^T ]*)(?:[T ](.*?)(Z|[+-]\d{2}(?::?\d{2})?)?)?$/.exec(value) ?? []
  const midnight = new Date(`${day}T00:00:00Z`)
  const time = new Date(
    clock
      ? `${day}T${clock}${zone.length === 3 ? `${zone}:00` : zone || 'Z'}`
      : midnight
  )
  if (
    Number.isNaN(midnight.getTime()) ||
    Number.isNaN(time.getTime()) ||
    midnight.toISOString().slice(0, 10) !== day
  ) {
    throw new UnprocessableContentError(`'${value}' is not a date and time`)
  }
  return time.toISOString()
}

export interface CollectionFilterCondition {
  column: string
  operator: (typeof COLLECTION_FILTER_OPERATORS)[number]
  value: unknown
}

/**
 * A filter as conditions that all apply. The caller's schema has already
 * limited the columns, the operators and the values; what it cannot say is that
 * a leaf names one column, and a column needs at least one operator.
 */
export const collectionConditions = (
  filter: object | object[] | undefined,
  kinds: Record<string, CollectionValueKind>
): CollectionFilterCondition[] =>
  [filter ?? []].flat().flatMap((leaf) => {
    const entries = Object.entries(leaf as Record<string, object>)
    if (entries.length !== 1) {
      throw new UnprocessableContentError('A filter names one column')
    }
    const [column, operators] = entries[0]!
    const used = Object.entries(operators).filter(
      ([, value]) => value !== undefined
    )
    if (!Object.hasOwn(kinds, column) || used.length === 0) {
      throw new UnprocessableContentError(
        `A filter on '${column}' is not valid`
      )
    }
    const convert = (value: unknown) =>
      kinds[column] === 'datetime' ? collectionDatetime(value as string) : value
    return used.map(([operator, value]) => {
      if (
        !(COLLECTION_FILTER_OPERATORS as readonly string[]).includes(operator)
      ) {
        throw new UnprocessableContentError(
          `'${operator}' is not a filter operator`
        )
      }
      const given = ['contains', 'startsWith', 'isEmpty'].includes(operator)
        ? value
        : Array.isArray(value)
          ? value.map(convert)
          : convert(value)
      const bounds = given as unknown[]
      return {
        column,
        operator: operator as CollectionFilterCondition['operator'],
        // Bounds come in either order.
        value:
          operator === 'between' && bounds[0]! > bounds[1]!
            ? [...bounds].reverse()
            : given,
      }
    })
  })

/** The conditions an addon's handlers are handed: only those they were written for. */
export const collectionBasicConditions = (
  filter: object | object[] | undefined,
  kinds: Record<string, CollectionValueKind>
): CollectionListCondition[] =>
  collectionConditions(filter, kinds) as CollectionListCondition[]

/** Where a sort looks: a column, or the title of the record a relation links. */
export interface CollectionSortSpec {
  kind: CollectionValueKind
  via?: {
    table: string
    key: string
    title: string
    kind: CollectionValueKind
  }
}

/** A page of at most 100, from an offset cursor. */
export const collectionPage = ({
  limit,
  cursor,
}: {
  limit?: number
  cursor?: string
}) => ({
  limit: Math.min(Math.max(limit ?? 20, 1), 100),
  offset: cursor === undefined ? 0 : Number(cursor),
})

/** A search for the text itself: the wildcards in it are plain characters. */
export const collectionLikeText = (text: string): string =>
  text.replace(/[!%_]/g, '!$&')

/** The `like` pattern of a search, to be used with `escape '!'`. */
export const collectionSearchPattern = (search: string): string =>
  `%${collectionLikeText(search)}%`

/** What the operators of a column depend on. */
export interface CollectionOperandColumn {
  family:
    | 'text'
    | 'uuid'
    | 'integer'
    | 'bigint'
    | 'real'
    | 'boolean'
    | 'timestamp'
    | 'json'
  /** The shape its value has in a request. */
  valueKind: CollectionValueKind
  enum?: readonly string[]
  references?: unknown
  primaryKey: boolean
  format?: string
}

const UNORDERED_INPUTS: CollectionInputKind[] = [
  'longtext',
  'richtext',
  'image',
]

/** Inputs whose value has no order a person reads: a picture, markup. */
const UNSORTABLE_INPUTS: CollectionInputKind[] = ['richtext', 'image']

/** Whether a column of this input kind cannot be sorted (a long text can). */
export const collectionUnsortable = (input: CollectionInputKind): boolean =>
  UNSORTABLE_INPUTS.includes(input)

/** Whether an input kind is a column only `isEmpty` filters. */
export const collectionUnordered = (input: CollectionInputKind): boolean =>
  UNORDERED_INPUTS.includes(input)

/**
 * The filter operators that mean something for a column, given the input kind
 * a screen shows it with. `basic` is the set an addon's handlers were written
 * for.
 */
export const collectionFilterOperators = (
  column: CollectionOperandColumn,
  input: CollectionInputKind = 'text',
  basic = false
): (typeof COLLECTION_FILTER_OPERATORS)[number][] => {
  const kind = column.valueKind
  if (basic) {
    if (kind === 'boolean') return ['equals']
    const ordered =
      !column.enum &&
      (kind === 'number' || kind === 'datetime' || column.format === 'isoDate')
    return [
      'equals',
      'in',
      ...(ordered ? (['gt', 'gte', 'lt', 'lte'] as const) : []),
    ]
  }
  if (collectionUnordered(input)) return ['isEmpty']
  const empty = column.primaryKey ? [] : (['isEmpty'] as const)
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
    ...(text ? (['contains'] as const) : []),
    ...(startsWith ? (['startsWith'] as const) : []),
    ...empty,
  ]
}

/** What decides whether a list row holds a column nobody named. */
export interface CollectionListableColumn {
  security?: 'public' | 'private' | 'pii' | 'secret'
  form: 'plain' | 'hashed' | 'wrapped' | 'sealed'
  family: string
  kind?: string
}

/**
 * Whether a column of the table a collection did not name may ride along in a
 * list row: never a secret, personal data, anything but plain text, or JSON.
 */
export const collectionListable = (column: CollectionListableColumn): boolean =>
  column.security !== 'secret' &&
  column.security !== 'pii' &&
  column.form === 'plain' &&
  column.family !== 'json' &&
  column.kind !== 'json'

/**
 * The columns a list may filter and sort by: every column a row holds except
 * personal data, those the collection excludes on purpose (`list.noFilter`,
 * `list.noSort`) and, for the sort, those with no order. What a collection
 * names in `list.filter` and `list.sort` is where a screen starts, not what is
 * allowed, so it does not narrow these.
 */
export const collectionListDefaults = (
  available: { name: string; personal: boolean; input?: CollectionInputKind }[],
  excluded: { noFilter?: readonly string[]; noSort?: readonly string[] } = {}
): { filter: string[]; sort: string[] } => {
  const open = available.filter(({ personal }) => !personal)
  return {
    filter: open
      .filter(({ name }) => !excluded.noFilter?.includes(name))
      .map(({ name }) => name),
    sort: open
      .filter(
        ({ name, input }) =>
          !collectionUnsortable(input ?? 'text') &&
          !excluded.noSort?.includes(name)
      )
      .map(({ name }) => name),
  }
}
