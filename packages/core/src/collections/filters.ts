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

/** One column a list row holds, as the list settings see it. */
export interface CollectionListAvailable {
  name: string
  /** Personal data: never filtered or sorted by, and never defaulted. */
  personal: boolean
  /**
   * For a relation that sorts by the title of the record it links: that
   * title's column, when it is personal data. A filter compares the key and
   * is not affected.
   */
  linkedPersonal?: string
  input?: CollectionInputKind
}

/**
 * The columns a list filters and sorts by when the collection does not say:
 * every column a row holds except personal data (for a sort, also a relation
 * whose linked title is personal), and for the sort only those with an order.
 */
export const collectionListDefaults = (
  available: CollectionListAvailable[]
): { filter: string[]; sort: string[] } => {
  const open = available.filter(({ personal }) => !personal)
  return {
    filter: open.map(({ name }) => name),
    sort: open
      .filter(
        ({ input, linkedPersonal }) =>
          !linkedPersonal && !collectionUnsortable(input ?? 'text')
      )
      .map(({ name }) => name),
  }
}

/** The most columns a list opens sorted by. */
const COLLECTION_INITIAL_SORT_LIMIT = 2

export interface CollectionListSettings {
  filter: string[]
  sort: string[]
  initialSort: { column: string; direction: 'asc' | 'desc' }[]
  /** What is wrong with the declaration, one sentence each. Empty when none. */
  problems: string[]
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Resolve `list.filter`, `list.sort` and `list.initialSort` as declared.
 * `true` or nothing is every eligible column of `available`, a list is only
 * those, `false` is a problem. An addon (`addon: true`) is not defaulted: it
 * names its columns, and sets no `initialSort`. The problems are for the build
 * to report; the settings returned with them are only what could be made of it.
 */
export const collectionListSettings = (
  declared: { filter?: unknown; sort?: unknown; initialSort?: unknown },
  available: CollectionListAvailable[],
  { addon = false }: { addon?: boolean } = {}
): CollectionListSettings => {
  const problems: string[] = []
  const defaults = collectionListDefaults(available)
  const byName = new Map(available.map((column) => [column.name, column]))

  /** The reason a column cannot be filtered or sorted by, if there is one. */
  const refusal = (name: string, key: 'filter' | 'sort' | 'initialSort') => {
    const column = byName.get(name)
    if (!column) return `which a list does not show`
    if (column.personal) return `which is personal data`
    if (key !== 'filter' && column.linkedPersonal) {
      return `a relation that sorts by the title of the record it links, and that title ('${column.linkedPersonal}') is personal data`
    }
    if (key !== 'filter' && collectionUnsortable(column.input ?? 'text')) {
      return `which has no order`
    }
    return undefined
  }

  const resolve = (key: 'filter' | 'sort'): string[] => {
    const value = declared[key]
    if (value === false) {
      problems.push(
        `list.${key} cannot be false: leave it out or say true for every column, or name the columns`
      )
      return []
    }
    if (value === undefined || value === true) {
      if (!addon) return defaults[key]
      if (value === true) {
        problems.push(
          `list.${key} cannot be true on an addon's collection: an addon must name its columns`
        )
      }
      return []
    }
    if (!Array.isArray(value)) {
      problems.push(`list.${key} must be true or a list of columns`)
      return []
    }
    const names = value.filter((name): name is string => {
      if (typeof name === 'string') return true
      problems.push(`list.${key} names ${JSON.stringify(name)}, not a column`)
      return false
    })
    if (new Set(names).size !== names.length) {
      problems.push(`list.${key} names a column twice`)
    }
    return names.filter((name) => {
      const why = refusal(name, key)
      if (why) problems.push(`list.${key} names '${name}', ${why}`)
      return !why
    })
  }
  const filter = resolve('filter')
  const sort = resolve('sort')

  const initialSort: CollectionListSettings['initialSort'] = []
  const value = declared.initialSort
  if (value !== undefined) {
    if (!Array.isArray(value)) {
      problems.push(`list.initialSort must be a list of columns`)
    } else if (addon) {
      problems.push(
        `list.initialSort is not allowed on an addon's collection, whose handlers set their own order`
      )
    } else {
      if (value.length > COLLECTION_INITIAL_SORT_LIMIT) {
        problems.push(
          `list.initialSort names more than ${COLLECTION_INITIAL_SORT_LIMIT} columns`
        )
      }
      for (const item of value) {
        const entry: Record<string, unknown> = isPlainRecord(item)
          ? item
          : { column: item }
        for (const key of Object.keys(entry)) {
          if (key !== 'column' && key !== 'direction') {
            problems.push(`unknown list.initialSort setting '${key}'`)
          }
        }
        const { column, direction = 'asc' } = entry
        if (typeof column !== 'string') {
          problems.push(
            `list.initialSort names ${JSON.stringify(column)}, not a column`
          )
        } else if (direction !== 'asc' && direction !== 'desc') {
          problems.push(
            `list.initialSort direction for ${JSON.stringify(column)} must be 'asc' or 'desc'`
          )
        } else if (initialSort.some((other) => other.column === column)) {
          problems.push(`list.initialSort names a column twice`)
        } else {
          const why = refusal(column, 'initialSort')
          if (why) {
            problems.push(`list.initialSort names '${column}', ${why}`)
          } else if (!sort.includes(column)) {
            problems.push(
              `list.initialSort names '${column}', which list.sort does not let a list sort by`
            )
          } else {
            initialSort.push({ column, direction })
          }
        }
      }
    }
  }
  return { filter, sort, initialSort, problems }
}
