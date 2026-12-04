import { COLLECTION_IMAGE_CHECK } from './serialize-collection-image-check.js'

/**
 * The code the generated functions share. It is written into the project, so
 * what a request may do is readable there beside the functions.
 */
export const serializeCollectionRuntime = ({
  errorLeaf,
}: {
  errorLeaf: string
}): string => `import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableContentError,
} from '${errorLeaf}'
import { PostgresAdapter, SqliteAdapter, sql } from 'kysely'
import type { SelectQueryBuilder } from 'kysely'
import type { AuditLog, ContentService } from '@pikku/core/services'
import type {
  CollectionDescription,
  CollectionConflictPayload,
  CollectionHandlers,
  CollectionsDescription,
  CollectionsHandlers,
  CollectionLinkCount,
  CollectionListCondition,
  CollectionOperation,
} from '@pikku/core/collections'
import { hasScopes } from '@pikku/core/scope'

export type CollectionValueKind = 'string' | 'number' | 'boolean' | 'datetime'

const TRUE: unknown[] = [true, 1, 1n, '1', 't', 'true']

/**
 * A timestamp is read as the database's own text, under a name of its own. A
 * driver that parses one reads a time without a zone in the server's zone.
 */
export const collectionText = <Column extends string>(column: Column) =>
  sql<string | null>\`cast(\${sql.ref(column)} as text)\`.as(
    \`collectionText\${column.charAt(0).toUpperCase()}\${column.slice(1)}\` as \`collectionText\${Capitalize<Column>}\`
  )

/** Stored text as a response carries it; text that is no time stays as it is. */
export const collectionStoredValue = (
  value: unknown,
  kind: CollectionValueKind
): unknown => {
  if (value === null || value === undefined) return null
  if (kind === 'number') return Number(value)
  if (kind === 'boolean') return TRUE.includes(value)
  if (kind !== 'datetime') return value
  try {
    return collectionDatetime(String(value))
  } catch {
    return value
  }
}

/** A database row as a response carries it: the same on every engine. */
export const toCollectionRow = <Row>(
  row: object,
  kinds: Record<keyof Row & string, CollectionValueKind>
): Row =>
  Object.fromEntries(
    Object.entries(kinds as Record<string, CollectionValueKind>).map(
      ([column, kind]) => {
        const selected =
          kind === 'datetime'
            ? \`collectionText\${column.charAt(0).toUpperCase()}\${column.slice(1)}\`
            : column
        return [
          column,
          collectionStoredValue((row as Record<string, unknown>)[selected], kind),
        ]
      }
    )
  ) as Row

/**
 * A date and time in the one form it is stored and compared in. One that names
 * no zone is UTC, whatever zone the server runs in, and a day that does not
 * exist is refused instead of rolling into the next month.
 */
export const collectionDatetime = (value: string): string => {
  const [, day = '', clock = '', zone = ''] =
    /^([^T ]*)(?:[T ](.*?)(Z|[+-]\\d{2}(?::?\\d{2})?)?)?$/.exec(value) ?? []
  const midnight = new Date(\`\${day}T00:00:00Z\`)
  const time = new Date(
    clock ? \`\${day}T\${clock}\${zone.length === 3 ? \`\${zone}:00\` : zone || 'Z'}\` : midnight
  )
  if (
    Number.isNaN(midnight.getTime()) ||
    Number.isNaN(time.getTime()) ||
    midnight.toISOString().slice(0, 10) !== day
  ) {
    throw new UnprocessableContentError(\`'\${value}' is not a date and time\`)
  }
  return time.toISOString()
}

/** A timestamp to store: left out stays left out, and \`null\` clears it. */
export const collectionStoredDatetime = <Value extends string | null | undefined>(
  value: Value
): Value => (typeof value === 'string' ? collectionDatetime(value) : value) as Value

/** The handlers an addon ships for one of its collections. */
export const collectionAddonHandlers = (
  handlers: CollectionsHandlers,
  collection: string
): CollectionHandlers => handlers[collection]!

/** A record a handler answered, cut down to the columns the collection shows. */
export const collectionRecord = <Row>(
  row: object | null | undefined,
  kinds: Record<string, CollectionValueKind>,
  tagged = false
): Row => {
  if (!row) throw new NotFoundError('There is no record with that id')
  const values = row as Record<string, unknown>
  const record = Object.fromEntries(
    Object.entries(kinds).map(([column, kind]) => {
      const value = values[column]
      return [
        column,
        collectionStoredValue(
          value instanceof Date ? value.toISOString() : value,
          kind
        ),
      ]
    })
  )
  return (
    tagged ? { ...record, tags: [...((values.tags as string[]) ?? [])] } : record
  ) as Row
}

/** What a handler is handed: the named values the caller gave, key by key. */
export const collectionPick = (
  values: object | undefined,
  kinds: Record<string, CollectionValueKind>
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(kinds).flatMap(([column, kind]) => {
      const value = (values as Record<string, unknown> | undefined)?.[column]
      if (value === undefined) return []
      return [
        [
          column,
          kind === 'datetime' && typeof value === 'string'
            ? collectionDatetime(value)
            : value,
        ],
      ]
    })
  )

/** The file storage an app with image fields has. */
export const collectionContent = (
  content: ContentService | undefined
): ContentService => {
  if (!content) {
    throw new Error('A collection with an image needs the content service')
  }
  return content
}

/** A key of its own for every upload, so no upload replaces another's file. */
export const collectionImageKey = (
  prefix: string,
  extensions: Record<string, string>,
  contentType: string
): string => \`\${prefix}\${crypto.randomUUID()}.\${extensions[contentType]}\`

${COLLECTION_IMAGE_CHECK}
/**
 * A short-lived link to show an image. Only a key of the field's own is signed:
 * whatever else a column holds gets none.
 */
export const collectionPreviewUrl = async (
  content: ContentService | undefined,
  bucket: string,
  prefix: string,
  key: unknown,
  visibility: 'public' | 'private' = 'private'
): Promise<string | null> =>
  typeof key === 'string' && key.startsWith(prefix) && !key.includes('..')
    ? collectionContent(content).getDownloadURL(
        visibility === 'public'
          ? { bucket, key, visibility }
          : { bucket, key, visibility, expiresInSeconds: 300 }
      )
    : null

/**
 * The links to show the images of a page of rows: one for each row that has a
 * picture, by the row's key. A field whose files are public gets a link that
 * does not expire.
 */
export const collectionRowPreviews = async (
  content: ContentService | undefined,
  rows: Record<string, unknown>[],
  primaryKey: string,
  fields: {
    name: string
    bucket: string
    prefix: string
    visibility: 'public' | 'private'
  }[]
): Promise<Record<string, Record<string, string | null>>> => {
  // No prototype, so a key such as \`__proto__\` is an entry like any other.
  const previews: Record<string, Record<string, string | null>> =
    Object.create(null)
  for (const row of rows) {
    const links: Record<string, string | null> = {}
    for (const field of fields) {
      links[field.name] = await collectionPreviewUrl(
        content,
        field.bucket,
        field.prefix,
        row[field.name],
        field.visibility
      )
    }
    previews[String(row[primaryKey])] = links
  }
  return previews
}

/**
 * The keys no row of the table holds any more. A key a caller set on a second
 * record is that record's file too, so it stays while any row names it.
 */
export const collectionUnused = async (
  db: { selectFrom: (table: any) => any },
  table: string,
  column: string,
  keys: unknown[]
): Promise<unknown[]> => {
  const free: unknown[] = []
  for (const key of keys) {
    if (typeof key !== 'string') continue
    const row = await db
      .selectFrom(table)
      .select(sql<number>\`count(*)\`.as('count'))
      .where(column, '=', key)
      .executeTakeFirst()
    if (Number(row?.count ?? 0) === 0) free.push(key)
  }
  return free
}

/**
 * Record the files a record no longer points at, once the change that dropped
 * them has been written. Nothing is deleted here: the check that a key is
 * unused and a delete cannot be made one step across the database and the file
 * store, so a write that attaches the same key in between would lose its file.
 * Each key is written to the audit log as \`collections.image.released\`, for a
 * later sweep to re-check and remove once it has been unused for a while. An app
 * without an audit log leaves the files in storage.
 */
export const collectionDropFiles = async (
  auditLog: AuditLog | undefined,
  files: { bucket: string; prefix: string; keys: unknown[]; visibility: 'public' | 'private' }[]
): Promise<void> => {
  for (const { bucket, prefix, keys, visibility } of files) {
    for (const key of keys) {
      if (typeof key !== 'string' || !key.startsWith(prefix) || key.includes('..')) {
        continue
      }
      try {
        await auditLog?.write({
          type: 'collections.image.released',
          source: 'explicit',
          outcome: 'success',
          metadata: { bucket, key, visibility },
        })
      } catch {
        // Left in storage.
      }
    }
  }
}

/** The fields a patch changes, of which there must be one. */
export const collectionChanged = (values: object): string[] => {
  const fields = Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([field]) => field)
  if (fields.length === 0) {
    throw new UnprocessableContentError('The patch changes nothing', [
      { path: [], rule: 'nothingChanged' },
    ])
  }
  return fields
}

/**
 * The fields a unique refusal is about. SQLite (and D1) name columns in the
 * message, as \`UNIQUE constraint failed: table.column\`, and Postgres in the
 * detail, as \`Key (column)=(value) already exists\`. The database names its
 * columns, which a query plugin may spell \`url_slug\` for the field \`urlSlug\`,
 * so each is matched to the field it is, and one that is no field is left out.
 */
const collectionTakenFields = (
  message: string,
  detail?: string,
  fields?: string[]
): string[] => {
  const sqlite = /UNIQUE constraint failed: (?!index\\b)([\\w.]+(?:,\\s*[\\w.]+)*)/i.exec(
    message
  )?.[1]
  const columns = (
    sqlite
      ? sqlite.split(',').map((part) => part.trim().split('.').pop()!)
      : (/^Key \\((.+?)\\)=/.exec(detail ?? '')?.[1] ?? '')
          .split(',')
          .map((part) => part.trim().replace(/^"|"\$/g, ''))
  ).filter((column) => /^[A-Za-z_][A-Za-z0-9_]*\$/.test(column))
  if (!fields) return columns
  const plain = (name: string) => name.replace(/_/g, '').toLowerCase()
  const named = columns.map(
    (column) =>
      fields.find((field) => field === column) ??
      fields.find((field) => plain(field) === plain(column))
  )
  return [...new Set(named.filter((field): field is string => !!field))]
}

/**
 * Answer what a database refuses as the caller's error, without repeating the
 * database's message, which can name tables and values.
 */
export const collectionWrite = async <Result>(
  operation: 'create' | 'update' | 'delete',
  write: () => Promise<Result>,
  fields?: string[]
): Promise<Result> => {
  try {
    return await write()
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string }
    const refused = (state: string[], sqlite: RegExp) =>
      state.includes(code ?? '') || sqlite.test(message ?? '')
    if (refused(['23505'], /UNIQUE constraint failed/i)) {
      throw new ConflictError(
        'A record with one of these values already exists',
        {
          fields: collectionTakenFields(
            message ?? '',
            (error as { detail?: string }).detail,
            fields
          ).map((field) => ({ path: [field], rule: 'taken' as const })),
        } satisfies CollectionConflictPayload
      )
    }
    if (refused(['23503', '23001'], /FOREIGN KEY constraint failed/i)) {
      if (operation === 'delete') {
        throw new ConflictError('Other records still refer to this one')
      }
      throw new UnprocessableContentError(
        'One of these values refers to a record that does not exist'
      )
    }
    if (
      refused(
        ['23502', '23514', '22001', '22003', '22007', '22008', '22P02'],
        /(CHECK|NOT NULL) constraint failed/i
      )
    ) {
      throw new UnprocessableContentError(
        'The database refused one of these values'
      )
    }
    throw error
  }
}

/**
 * Record a change in the audit log, when the app has one. It names the record
 * and the fields that changed, never a value: values can be personal data.
 */
export const collectionAudit = async (
  auditLog: AuditLog | undefined,
  change: 'created' | 'updated' | 'deleted',
  collection: string,
  id: string | number,
  fields: string[] = []
): Promise<void> => {
  await auditLog?.write({
    type: \`collections.record.\${change}\`,
    source: 'explicit',
    outcome: 'success',
    metadata: { collection, id: String(id), fields },
  })
}

/** Record that an addon's action ran, when the app has an audit log. */
export const collectionAuditAction = async (
  auditLog: AuditLog | undefined,
  action: string,
  collection: string,
  id: string | number
): Promise<void> => {
  await auditLog?.write({
    type: 'collections.record.action',
    source: 'explicit',
    outcome: 'success',
    metadata: { collection, id: String(id), action },
  })
}

const OPERATORS = [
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

export interface CollectionFilterCondition {
  column: string
  operator: (typeof OPERATORS)[number]
  value: unknown
}

/**
 * A filter as conditions that all apply. The schema has already limited the
 * columns, the operators and the values; what it cannot say is that a column
 * needs at least one operator.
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
      throw new UnprocessableContentError(\`A filter on '\${column}' is not valid\`)
    }
    const convert = (value: unknown) =>
      kinds[column] === 'datetime' ? collectionDatetime(value as string) : value
    return used.map(([operator, value]) => {
      if (!(OPERATORS as readonly string[]).includes(operator)) {
        throw new UnprocessableContentError(
          \`'\${operator}' is not a filter operator\`
        )
      }
      const given = ['contains', 'startsWith', 'isEmpty'].includes(operator)
        ? value
        : Array.isArray(value)
          ? value.map(convert)
          : convert(value)
      return {
        column,
        operator: operator as CollectionFilterCondition['operator'],
        // Bounds come in either order.
        value:
          operator === 'between' && (given as unknown[])[0]! > (given as unknown[])[1]!
            ? [...(given as unknown[])].reverse()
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

/**
 * A column as a filter or a sort compares it. SQLite holds a time as text, and
 * a column's default writes it in another form than a collection write does, so both are
 * compared in the form of a collection write there. Other engines compare times as times.
 */
export const collectionComparable = (
  db: { getExecutor(): { adapter: unknown } },
  column: string,
  kinds: Record<string, CollectionValueKind>
) =>
  kinds[column] === 'datetime' &&
  db.getExecutor().adapter instanceof SqliteAdapter
    ? sql\`strftime('%Y-%m-%dT%H:%M:%fZ', \${sql.ref(column)})\`
    : sql.ref(column)

export const COLLECTION_SQL_OPERATORS = {
  equals: '=',
  in: 'in',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
} as const

/** A search for the text itself: the wildcards in it are plain characters. */
const collectionLikeText = (text: string): string =>
  text.replace(/[!%_]/g, '!$&')

/**
 * One condition as SQL. A comparison that leaves out a missing value in SQL
 * (\`<>\`, \`not in\`) keeps it here: not 'draft' includes an entry with no status.
 */
export const collectionFilter = (
  db: { getExecutor(): { adapter: unknown } },
  { column, operator, value }: CollectionFilterCondition,
  kinds: Record<string, CollectionValueKind>
) => {
  const compared = collectionComparable(db, column, kinds)
  const raw = sql.ref(column)
  const list = (values: unknown) => sql.join(values as unknown[])
  const empty = kinds[column] === 'string'
    ? sql<boolean>\`(\${raw} is null or cast(\${raw} as text) = '')\`
    : sql<boolean>\`\${raw} is null\`
  switch (operator) {
    case 'in':
      return sql<boolean>\`\${compared} in (\${list(value)})\`
    case 'not':
      return sql<boolean>\`(\${compared} <> \${value} or \${raw} is null)\`
    case 'notIn':
      return sql<boolean>\`(\${compared} not in (\${list(value)}) or \${raw} is null)\`
    case 'between': {
      const [low, high] = value as [unknown, unknown]
      return sql<boolean>\`\${compared} between \${low} and \${high}\`
    }
    case 'contains':
      return sql<boolean>\`lower(cast(\${raw} as text)) like lower(\${\`%\${collectionLikeText(value as string)}%\`}) escape '!'\`
    case 'startsWith':
      return sql<boolean>\`lower(cast(\${raw} as text)) like lower(\${\`\${collectionLikeText(value as string)}%\`}) escape '!'\`
    case 'isEmpty':
      return value ? empty : sql<boolean>\`not \${empty}\`
    default:
      return sql<boolean>\`\${compared} \${sql.raw(COLLECTION_SQL_OPERATORS[operator])} \${value}\`
  }
}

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

const DIGITS = '0123456789'.split('')
const NO_DIGIT = 1000000000
// The position of the first digit of a text, which is a large number when it has none.
const firstDigit = (rest: string) =>
  \`min(\${DIGITS.map((d) => \`coalesce(nullif(instr(\${rest}, '\${d}'), 0), \${NO_DIGIT})\`).join(', ')})\`

/**
 * A text as a key that sorts in a person's order: lower case, and a number
 * inside it as a number ("Lesson 2" before "Lesson 10"). SQLite has no
 * collation to ask for, so the key is built by a recursive query that pads each
 * run of digits to 20 places; Postgres builds it from a regular expression, so
 * it needs no ICU collation; any other engine compares length, then text.
 */
const collectionNaturalKeys = (
  db: { getExecutor(): { adapter: unknown } },
  text: ReturnType<typeof sql>
) => {
  const { adapter } = db.getExecutor()
  if (adapter instanceof SqliteAdapter) {
    const at = firstDigit('"rest"')
    const run = \`(length(substr("rest", \${at})) - length(ltrim(substr("rest", \${at}), '\${DIGITS.join('')}')))\`
    return [
      sql<string>\`(with recursive "collectionNatural"("rest", "key") as (
        select lower(cast(\${text} as text)), ''
        union all
        select
          case when \${sql.raw(at)} = \${sql.raw(String(NO_DIGIT))} then '' else substr("rest", \${sql.raw(at)} + \${sql.raw(run)}) end,
          "key" || case when \${sql.raw(at)} = \${sql.raw(String(NO_DIGIT))} then "rest"
            else substr("rest", 1, \${sql.raw(at)} - 1) || substr('00000000000000000000', 1, max(0, 20 - \${sql.raw(run)})) || substr("rest", \${sql.raw(at)}, \${sql.raw(run)}) end
        from "collectionNatural" where "rest" <> ''
      ) select "key" from "collectionNatural" where "rest" = '')\`,
    ]
  }
  if (adapter instanceof PostgresAdapter) {
    return [
      sql<string>\`(select coalesce(string_agg(case when "m"[1] is not null then lpad("m"[1], 20, '0') else "m"[2] end, '' order by "n"), '') from regexp_matches(lower(cast(\${text} as text)), '(\\\\d+)|(\\\\D+)', 'g') with ordinality as "t"("m", "n"))\`,
    ]
  }
  return [sql<number>\`length(\${text})\`, sql<string>\`lower(cast(\${text} as text))\`]
}

/**
 * Sort a query by a column. Text sorts in a person's order, a number or a time
 * by its value, a relation by the title of the record it links. A missing value
 * comes last either way, and rows that sort alike keep the order of the caller's
 * next key.
 */
export const collectionSort = <Query extends SelectQueryBuilder<any, any, any>>(
  query: Query,
  db: { getExecutor(): { adapter: unknown } },
  table: string,
  column: string,
  direction: 'asc' | 'desc',
  spec: CollectionSortSpec
): Query => {
  const { via } = spec
  const kind = via ? via.kind : spec.kind
  const own = sql.ref(\`\${table}.\${column}\`)
  const source = via
    ? sql\`(select \${sql.ref(\`collectionSortTarget.\${via.title}\`)} from \${sql.table(via.table)} as "collectionSortTarget" where \${sql.ref(\`collectionSortTarget.\${via.key}\`)} = \${own})\`
    : own
  const value =
    kind === 'datetime' && db.getExecutor().adapter instanceof SqliteAdapter
      ? sql\`strftime('%Y-%m-%dT%H:%M:%fZ', \${source})\`
      : source
  const keys = kind === 'string' ? collectionNaturalKeys(db, source) : [value]
  let sorted = (query as SelectQueryBuilder<any, any, any>).orderBy(
    sql\`\${source} is null\`,
    'asc'
  )
  for (const key of keys) sorted = sorted.orderBy(key, direction)
  return sorted as Query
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
export const collectionSearchPattern = (search: string): string =>
  \`%\${collectionLikeText(search)}%\`

/** A caller, as the generated functions need to know one. */
type CollectionSession = {
  userId?: string
  scopes?: string[]
  scopesResolvedAt?: number
}

type CollectionScopeServices = {
  scopeService?: { resolveScopes: (userId: string) => Promise<string[]> }
}

/**
 * The scopes the caller holds now. A session that carries a snapshot of stored
 * grants is read again, so a revoked grant counts at once; scopes a session was
 * given outright carry no stamp and stand as they are.
 */
export const collectionLiveScopes = async (
  { scopeService }: CollectionScopeServices,
  session: CollectionSession
): Promise<string[]> =>
  session.scopesResolvedAt === undefined || !session.userId || !scopeService
    ? (session.scopes ?? [])
    : scopeService.resolveScopes(session.userId)

type CollectionAppCheck = (services: any, data: any, wire: any) => unknown

export interface CollectionDescribedCollection {
  description: CollectionDescription
  /** The app's checks, by operation and by action. */
  checks: Partial<Record<string, CollectionAppCheck>>
}

/**
 * Whether the app's check lets this caller through, as far as it can be said
 * without a record: a check that reads one is left to the function it guards.
 */
const collectionSessionCheck = async (
  check: CollectionAppCheck | undefined,
  services: object,
  session: CollectionSession | undefined
): Promise<boolean> =>
  !check ||
  !('__pikkuAuth' in check) ||
  Boolean(await check(services, undefined, { session }))

export const collectionHolds = async (
  scopes: string[],
  services: CollectionScopeServices,
  session: CollectionSession | undefined
): Promise<boolean> =>
  Boolean(session) &&
  hasScopes(scopes, await collectionLiveScopes(services, session as CollectionSession))

/** The app's check of the operation an upload is for, when it has one. */
export const collectionMustPass = async <Operation extends string>(
  checks: Partial<Record<Operation, CollectionAppCheck>>,
  operation: Operation,
  services: object,
  session: CollectionSession | undefined
): Promise<void> => {
  if (
    !session ||
    !(await collectionSessionCheck(checks[operation], services, session))
  ) {
    throw new ForbiddenError('You may not upload for this')
  }
}

/**
 * Whether the caller may point a record at another collection: its read scope,
 * and its read check when it has one. Asked before the target is looked up, so
 * a caller without it learns nothing about which records exist.
 */
export const collectionMayLink = async (
  scope: string,
  services: object,
  session: CollectionSession | undefined,
  check?: CollectionAppCheck
): Promise<void> => {
  if (
    !(await collectionHolds([scope], services as CollectionScopeServices, session)) ||
    !(await collectionSessionCheck(check, services, session))
  ) {
    throw new ForbiddenError('You may not link to these records')
  }
}

/** The record a relation names, which has to be there. */
export const collectionLinked = (found: unknown, field: string): void => {
  if (!found) {
    throw new UnprocessableContentError(
      \`'\${field}' refers to a record that does not exist\`,
      [{ path: [field], rule: 'linkGone' }]
    )
  }
}


/** Where records of another table point at the collection's records. */
export interface CollectionLinkSource {
  table: string
  column: string
  /** The collection that table is, when it is one. */
  collection: string | null
  label: string | null
  /** The app's read check of that collection, when it has one. */
  check?: CollectionAppCheck
  /**
   * The primary key, when the table is the collection's own: a record that
   * points at itself goes with it, so it is not counted.
   */
  primaryKey?: string
}

/**
 * What still points at a record: for each place that does, how many records.
 * A place the caller may not read is counted all the same, without a name.
 */
export const collectionLinks = async (
  db: { selectFrom: (table: any) => any },
  services: object,
  session: CollectionSession | undefined,
  id: string | number,
  sources: CollectionLinkSource[],
  named = false
): Promise<CollectionLinkCount[]> => {
  const linked = []
  for (const source of sources) {
    let query = db
      .selectFrom(source.table)
      .select(sql<number>\`count(*)\`.as('count'))
      .where(source.column, '=', id)
    if (source.primaryKey) query = query.where(source.primaryKey, '!=', id)
    const row = await query.executeTakeFirst()
    const count = Number(row?.count ?? 0)
    if (count === 0) continue
    const readable =
      source.collection !== null &&
      (await collectionHolds(
        [\`collections:\${source.collection}:read\`],
        services as CollectionScopeServices,
        session
      )) &&
      (await collectionSessionCheck(source.check, services, session))
    // A read of the counts tells only what the caller may read; a refused delete says the rest, unnamed.
    if (named && !readable) continue
    linked.push(
      readable
        ? {
            collection: source.collection,
            label: source.label,
            field: source.column,
            count,
          }
        : { collection: null, label: null, field: '', count }
    )
  }
  return linked
}

/** A delete is refused while records still point at the one it removes. */
export const collectionRefuseLinked = (
  linked: CollectionLinkCount[]
): void => {
  if (linked.length > 0) {
    throw new ConflictError('Other records still refer to this one', {
      linked,
    } satisfies CollectionConflictPayload)
  }
}

/** The description cut down to what the caller may do. */
export const collectionDescribe = async (
  collections: CollectionDescribedCollection[],
  services: object,
  session: CollectionSession | undefined
): Promise<CollectionsDescription> => {
  if (!session) return { collections: [] }
  const scopes = await collectionLiveScopes(services as CollectionScopeServices, session)
  const readable: CollectionDescribedCollection[] = []
  for (const collection of collections) {
    const read = \`collections:\${collection.description.name}:read\`
    if (
      hasScopes([read], scopes) &&
      (await collectionSessionCheck(collection.checks.read, services, session))
    ) {
      readable.push(collection)
    }
  }
  const targets = new Set(readable.map((c) => c.description.name))

  return {
    collections: await Promise.all(
      readable.map(async ({ description, checks }) => {
        const held = new Set<CollectionOperation>(['read'])
        for (const operation of description.operations) {
          if (
            operation !== 'read' &&
            hasScopes([\`collections:\${description.name}:\${operation}\`], scopes) &&
            (await collectionSessionCheck(checks[operation], services, session))
          ) {
            held.add(operation)
          }
        }
        const writes = held.has('create') || held.has('edit')
        const actions = []
        for (const action of description.actions) {
          if (
            hasScopes([\`collections:\${description.name}:\${action.name}\`], scopes) &&
            (await collectionSessionCheck(checks[action.name], services, session))
          ) {
            actions.push(action)
          }
        }
        const { functions } = description
        return {
          ...description,
          operations: description.operations.filter((op) => held.has(op)),
          actions,
          functions: {
            list: functions.list,
            get: functions.get,
            ...(functions.links ? { links: functions.links } : {}),
            ...(held.has('create') ? { create: functions.create } : {}),
            ...(held.has('edit') ? { update: functions.update } : {}),
            ...(held.has('delete') ? { delete: functions.delete } : {}),
          },
          deletesAlso: held.has('delete') ? description.deletesAlso : [],
          linkedFrom: description.linkedFrom.filter((link) =>
            targets.has(link.collection)
          ),
          fields: description.fields.map(
            ({ uploadFunction, optionsFunction, ...field }) => ({
              ...field,
              editable: field.editable && writes,
              required: field.required && held.has('create'),
              ...(writes && uploadFunction ? { uploadFunction } : {}),
              ...(optionsFunction && targets.has(field.target!)
                ? { optionsFunction }
                : {}),
            })
          ),
        }
      })
    ),
  }
}
`
