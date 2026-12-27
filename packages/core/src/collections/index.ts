/**
 * The plain declaration of what the collection backend may show and change: data, not code.
 *
 * `db/collections.ts` declares one collection per table, beside `db/tables.ts`. The CLI
 * loads it, checks it against the tables and writes the functions into the
 * project. Nothing here queries a database or renders anything: this module
 * holds the declaration, the description the generated `describeCollections` function
 * answers with, and the contract of the handlers an addon ships.
 */
import type { TablesDeclaration } from '../db/index.js'
import type { CoreUserSession } from '../types/core.types.js'
import type { FieldProblem, FieldRule } from '../errors/errors.js'
import type {
  collectionFilterOperatorNames,
  CollectionFilterTree,
} from './filters.js'

export * from './filters.js'

/** The image types an image field may accept. */
export type CollectionImageType =
  'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'image/avif'

/** What every editable field may say about itself. */
export interface CollectionFieldTexts {
  /** Defaults to the column name, humanised. */
  label?: string
  /** A line shown beside the field. */
  help?: string
}

/** A field whose input is derived from its column. */
export type CollectionDerivedField = CollectionFieldTexts & {
  input?: undefined
}

/** Free text, or the Markdown subset a rich text editor writes. */
export type CollectionTextField =
  | 'longtext'
  | 'richtext'
  | (CollectionFieldTexts & { input: 'longtext' | 'richtext' })

/** An integer in minor units, with the column or the ISO 4217 code that says which currency. */
export type CollectionMoneyField = CollectionFieldTexts & {
  input: 'money'
  /** A column of the same table, or a constant such as `'EUR'`. */
  currency: string
}

/** An uploaded image. The column stores a key the server builds, never a URL. */
export type CollectionImageField = CollectionFieldTexts & {
  input: 'image'
  /** A bucket listed in `content.buckets`. */
  bucket: string
  accept: readonly CollectionImageType[]
  /**
   * The largest size an upload URL is issued for, and the largest stored file a
   * record takes.
   */
  maxBytes: number
  /**
   * Whether the stored files get links that never expire. Defaults to whether
   * the collection has `publicRead`.
   */
  public?: boolean
}

/** A column with `references`, whose target is itself a collection. */
export type CollectionRelationField =
  'relation' | (CollectionFieldTexts & { input: 'relation' })

/** A list of short strings an addon's handlers store. It is no column, so only an addon's own collections have it. */
export type CollectionTagsField =
  | 'tags'
  | (CollectionFieldTexts & {
      input: 'tags'
      maxItems?: number
      maxLength?: number
    })

/** Any field declaration. */
export type CollectionFieldDeclaration =
  | true
  | CollectionDerivedField
  | CollectionTextField
  | CollectionMoneyField
  | CollectionImageField
  | CollectionRelationField
  | CollectionTagsField

/**
 * A check of the app's own, as `'<module>#<export>'` with the module's path from
 * the project root. It can only narrow what the collection's scopes allow.
 */
export type CollectionCheckReference = `${string}#${string}`

/**
 * The app's checks on a collection. `read` guards every function of the
 * collection that returns data, so it must be a `pikkuAuth`.
 */
export interface CollectionChecks {
  read?: CollectionCheckReference
  create?: CollectionCheckReference
  edit?: CollectionCheckReference
  delete?: CollectionCheckReference
}

/** A named change an addon's handler makes, such as publishing. */
export interface CollectionActionDeclaration<Column extends string = string> {
  label: string
  /** Columns the action takes as input, each optional. */
  input?: readonly Column[]
  /** A question to ask before the action runs. */
  confirm?: string
}

type TextColumnType = 'id' | 'key' | 'text' | `string(${number})`

/** A column no collection may name at all. */
type HiddenColumn =
  | { security: 'secret' }
  | { form: 'hashed' | 'wrapped' | 'sealed' }
  | { type: 'json' }
  | { kind: 'json' }

type ServerColumn = { primaryKey: true } | { input: false }

type FieldFor<Column> =
  | true
  | CollectionDerivedField
  | (Column extends { type: TextColumnType }
      ? CollectionTextField | CollectionImageField
      : never)
  | (Column extends { type: 'integer' | 'bigint' }
      ? CollectionMoneyField
      : never)
  | (Column extends { references: string } ? CollectionRelationField : never)

type ShownColumns<Columns> = {
  [Name in keyof Columns]: Columns[Name] extends HiddenColumn ? never : Name
}[keyof Columns] &
  string

type EditableColumns<Columns> = {
  [Name in ShownColumns<Columns>]: Columns[Name &
    keyof Columns] extends ServerColumn
    ? never
    : Name
}[ShownColumns<Columns>]

export interface CollectionShape<Column extends string> {
  label: string
  /** The column that names a record. */
  title: Column
  /** An image column shown beside the title. */
  thumbnail?: Column
  /** A column shown as a record's state. */
  badge?: Column
  /**
   * The app's site shows these records to visitors who are not signed in.
   * The images of the collection then get links that never expire, so the
   * site can show them. Without it they are private, with short-lived links.
   * An image field can say otherwise with its own `public`.
   */
  publicRead?: true
  list: {
    columns: readonly Column[]
    /**
     * The columns a caller may filter on. `true`, or left out, is every
     * readable column of a type with filter behaviour (never `pii` or secret
     * ones); a list means only those. An addon's own collection must name its
     * columns: `true` is a build error there, and left out means none.
     */
    filter?: true | readonly Column[]
    /**
     * The columns a caller may sort by. `true`, or left out, is every readable
     * column that has an order (never `pii` or secret ones, pictures, rich
     * text); a list means only those. A relation column sorts by the title of
     * the record it links, so it is left out when that title is personal data,
     * and naming it is a build error. An addon's own collection must name its
     * columns: `true` is a build error there, and left out means none.
     */
    sort?: true | readonly Column[]
    /**
     * The order a list opens in when a request gives no sort: up to 2
     * entries, each a column of `sort` (ascending) or `{ column, direction }`.
     * Not allowed on an addon's collection. A request that sends `sort: []`
     * asks for no sort at all, which is the primary-key order.
     */
    initialSort?: readonly (
      Column | { column: Column; direction: 'asc' | 'desc' }
    )[]
    /** Listed text columns a search looks in, never `pii` ones. */
    search?: readonly Column[]
  }
  /** Read-only columns the record view adds. */
  detail?: readonly Column[]
  /** Columns a visitor filled in: read-only, and shown as untrusted text. */
  submitted?: readonly Column[]
  groups?: readonly {
    label: string
    fields: readonly (Column | 'tags')[]
  }[]
  /** Every `pii` column the collection shows must be named here. */
  pii?: readonly Column[]
  /** Off unless `true`. */
  create?: boolean
  /** Off unless `true`. */
  delete?: boolean
  permissions?: CollectionChecks
  /** Addon collections only: each has a handler the addon ships. */
  actions?: Record<string, CollectionActionDeclaration<Column>>
}

/**
 * The system fields every collection has: when a record was created and when
 * it was last updated. The CLI adds the columns and the generated create and
 * update functions stamp them, so a caller never writes them.
 */
export type CollectionTimestampKind = 'createdAt' | 'updatedAt'

/** The column that holds each, by the name the table gives it. */
export type CollectionTimestamps = Partial<
  Record<CollectionTimestampKind, string>
>

/** One collection over the table whose columns are `Columns`. The key order of `edit` is the form order. */
export type CollectionDeclaration<Columns = Record<string, unknown>> =
  string extends keyof Columns
    ? CollectionShape<string> & {
        edit?: Record<string, CollectionFieldDeclaration>
      }
    : // The created and updated dates are on every collection's table, whether
      // or not the table declares them, so a list may name them.
      CollectionShape<ShownColumns<Columns> | CollectionTimestampKind> & {
        edit?: {
          [Name in EditableColumns<Columns>]?: FieldFor<
            Columns[Name & keyof Columns]
          >
        } & { tags?: CollectionTagsField }
      }

/**
 * An addon's collection, switched on by the app that wires the addon. It may
 * switch operations and actions off and add checks, never add either.
 */
export interface CollectionAddonCollectionDeclaration {
  /** The name the addon is wired under. */
  from: string
  create?: false
  edit?: false
  delete?: false
  actions?: Record<string, false>
  permissions?: CollectionChecks &
    Record<string, CollectionCheckReference | undefined>
}

type CollectionEntry<
  Tables extends TablesDeclaration,
  Name,
> = string extends keyof Tables
  ? CollectionDeclaration | CollectionAddonCollectionDeclaration
  : Name extends keyof Tables
    ? CollectionDeclaration<Tables[Name]['columns']>
    : CollectionAddonCollectionDeclaration

/**
 * Declare the collections of `db/collections.ts`. Name your tables as the type
 * argument and a collection's columns are checked where they are written:
 * `defineCollections<typeof tables>()({ ... })`. A key that names no table
 * of yours switches on an addon's collection, with `from`.
 *
 * Returns the declaration unchanged.
 *
 * @example snippet: collectionsDeclaration
 */
export const defineCollections =
  <Tables extends TablesDeclaration = TablesDeclaration>() =>
  <Name extends string>(collections: {
    [Key in Name]: CollectionEntry<Tables, Key>
  }): { [Key in Name]: CollectionEntry<Tables, Key> } =>
    collections

// ─── What describeCollections answers ───────────────────────────────────────────────

export type CollectionOperation = 'read' | 'create' | 'edit' | 'delete'

/** How a screen edits or shows one field. */
export type CollectionInputKind =
  | 'text'
  | 'longtext'
  | 'richtext'
  | 'select'
  | 'toggle'
  | 'number'
  | 'datetime'
  | 'date'
  | 'email'
  | 'url'
  | 'money'
  | 'image'
  | 'relation'
  | 'tags'

export interface CollectionFieldDescription {
  name: string
  label: string
  input: CollectionInputKind
  /** In the form of the operations the caller holds. */
  editable: boolean
  /** A create must give it. */
  required: boolean
  /** It may be cleared with `null`. */
  nullable: boolean
  help?: string
  options?: string[]
  min?: number
  max?: number
  maxLength?: number
  maxItems?: number
  currency?: { column: string } | { code: string }
  accept?: string[]
  maxBytes?: number
  /** The function that issues an upload URL for an image field. */
  uploadFunction?: string
  /** The function that searches a relation's targets, when the caller may read them. */
  optionsFunction?: string
  /** The collection a relation points at. */
  target?: string
  /** A visitor wrote it: render it as text, never as markup. */
  untrusted?: boolean
  /**
   * The filter operators a list request takes on this field. Absent or empty:
   * the field cannot be filtered.
   */
  filterable?: CollectionFilterOperator[]
  /** A list request may sort by this field. */
  sortable?: boolean
  /**
   * The server stamps it, and nobody writes it: the created date or the
   * updated date every collection has.
   */
  system?: 'createdAt' | 'updatedAt'
}

/** What a list filter leaf compares a column with: `{ <column>: { <operator>: <value> } }`. */
export type CollectionFilterOperator =
  (typeof collectionFilterOperatorNames)[number]

/**
 * A column every record has, apart from the declared fields: its reference
 * number, and when it was created and last changed.
 */
export interface CollectionSystemFieldDescription {
  name: string
  kind: 'id' | 'created' | 'updated'
  label: string
  /** How a screen shows it, as the input of a field does. */
  input: CollectionInputKind
  filterable?: CollectionFilterOperator[]
  sortable?: boolean
}

export interface CollectionActionDescription {
  name: string
  label: string
  /** The function that runs it. */
  function: string
  input: CollectionFieldDescription[]
  confirm?: string
}

export interface CollectionDescription {
  name: string
  label: string
  /** The addon that ships the collection, absent for the app's own. */
  from?: string
  primaryKey: string
  /** The columns that hold the created and the updated date. */
  timestamps: CollectionTimestamps
  title: string
  thumbnail?: string
  badge?: string
  /** What this caller may do. */
  operations: CollectionOperation[]
  /** Function names by operation, only for those in `operations`. */
  functions: {
    list: string
    get: string
    /** Counts what points at a record, when anything can. */
    links?: string
    create?: string
    update?: string
    delete?: string
  }
  actions: CollectionActionDescription[]
  list: {
    /** What a list shows by default. */
    columns: string[]
    /** Every column a list row holds, which `columns` is a part of. */
    available: string[]
    /** Every column a filter may name. */
    filter: string[]
    /** Every column a sort may name. */
    sort: string[]
    /** The order a list opens in, by these columns in turn. */
    initialSort: { column: string; direction: 'asc' | 'desc' }[]
    search: string[]
  }
  /** The reference number and, when the table has them, the creation and change times. */
  system?: CollectionSystemFieldDescription[]
  detail: string[]
  submitted: string[]
  groups: { label: string; fields: string[] }[]
  pii: string[]
  /** Tables whose rows are deleted or cleared along with a record. */
  deletesAlso: string[]
  /** The collections, and the field of each, whose records point at this one's, for those the caller may read. */
  linkedFrom: { collection: string; field: string }[]
  fields: CollectionFieldDescription[]
}

export interface CollectionsDescription {
  collections: CollectionDescription[]
}

// ─── What an addon's handlers are given ─────────────────────────────────────

export type CollectionRecordId = string | number

/** One record as it crosses the handler boundary, keyed by column. */
export type CollectionRecord = Record<string, unknown>

/** One filter a caller gave, already checked against the collection's allowlist. */
export interface CollectionListCondition {
  column: string
  operator: 'equals' | 'in' | 'gt' | 'gte' | 'lt' | 'lte'
  value: unknown
}

/** A list request, checked and normalised before a handler sees it. */
export interface CollectionListQuery {
  /** Between 1 and 100. */
  limit: number
  offset: number
  /** The conditions on the collection's columns, combined with `and`, `or` and `not`; none when the caller sent no filter. */
  filter?: CollectionFilterTree<CollectionListCondition>
  sort: { column: string; direction: 'asc' | 'desc' }[]
  search?: string
}

/**
 * One handler of an addon's collection. The input is checked, and the caller's
 * scopes and the app's checks have passed, before it runs. It gets the services
 * the generated function passes it, which are the database and the logger.
 */
export type CollectionHandler<Services, Input, Output> = (
  services: Services,
  input: Input,
  session: CoreUserSession | undefined
) => Promise<Output>

/** The handlers of one addon collection: one for every operation and action it declares. */
export interface CollectionHandlers<Services = any> {
  /** Return `limit` records at most, and whether more follow. */
  list: CollectionHandler<
    Services,
    CollectionListQuery,
    { rows: object[]; hasMore: boolean }
  >
  get: CollectionHandler<Services, { id: CollectionRecordId }, { row: object }>
  create?: CollectionHandler<
    Services,
    { values: CollectionRecord },
    { row: object }
  >
  update?: CollectionHandler<
    Services,
    {
      id: CollectionRecordId
      patch: CollectionRecord
      expectedUpdatedAt?: string
    },
    { row: object }
  >
  delete?: CollectionHandler<
    Services,
    { id: CollectionRecordId },
    { removed: boolean }
  >
  actions?: Record<
    string,
    CollectionHandler<
      Services,
      { id: CollectionRecordId; input: CollectionRecord },
      { row: object }
    >
  >
}

/** What an addon exports as `collectionHandlers` from `<package>/collections`, keyed by collection. */
export type CollectionsHandlers<Services = any> = Record<
  string,
  CollectionHandlers<Services>
>

/**
 * Why a generated collection write refused one value: a schema rule, or one only
 * a collection knows.
 */
export type CollectionFieldRule =
  | FieldRule
  | 'linkGone'
  | 'taken'
  | 'imageMissing'
  | 'imageType'
  | 'imageSize'
  | 'imageBroken'
  | 'nothingChanged'

/** One value a collection write refused. */
export type CollectionFieldProblem = FieldProblem<CollectionFieldRule>

/**
 * How many records of one collection still refer to a record, through one field.
 * `collection` and `label` are null where the caller may not read that collection.
 */
export interface CollectionLinkCount {
  collection: string | null
  label: string | null
  field: string
  count: number
}

/** The `payload` of a `ConflictError` a collection write or delete throws. */
export interface CollectionConflictPayload {
  fields?: CollectionFieldProblem[]
  /** The collections whose records still refer to the one being deleted. */
  linked?: CollectionLinkCount[]
}
