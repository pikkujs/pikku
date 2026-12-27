import type {
  CollectionImageType,
  CollectionInputKind,
  CollectionTimestamps,
} from '@pikku/core/collections'
import type { ColumnType } from '@pikku/core/db'

/** What a column holds, which decides how it is validated, read and written. */
export type CollectionColumnFamily =
  | 'text'
  | 'uuid'
  | 'integer'
  | 'bigint'
  | 'real'
  | 'boolean'
  | 'timestamp'
  | 'json'

export interface CollectionColumn {
  name: string
  type: ColumnType
  family: CollectionColumnFamily
  /** `kind: 'date'` or `kind: 'bool'`, which change the TypeScript type. */
  kind?: string
  nullable: boolean
  hasDefault: boolean
  hasOnUpdate: boolean
  primaryKey: boolean
  security: 'public' | 'private' | 'pii' | 'secret'
  form: 'plain' | 'hashed' | 'wrapped' | 'sealed'
  inputFalse: boolean
  format?: string
  enum?: readonly string[]
  min?: number
  max?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  references?: { table: string; column: string }
}

export interface CollectionImageSettings {
  bucket: string
  accept: CollectionImageType[]
  maxBytes: number
  /** Its files have links that do not expire, and are stored where a site can read them. */
  public: boolean
}

export interface CollectionModelField {
  name: string
  label: string
  help?: string
  input: CollectionInputKind
  image?: CollectionImageSettings
  currency?: { column: string } | { code: string }
  /** The collection a relation points at. */
  target?: string
}

export type CollectionModelImageField = CollectionModelField & {
  image: CollectionImageSettings
}

export interface CollectionCheck {
  /** The module's path from the project root. */
  module: string
  exportName: string
}

/** Keyed by operation, and on an addon's collection by action too. */
export type CollectionsModelChecks = Record<string, CollectionCheck>

/** A named change an addon's handler makes. */
export interface CollectionsModelAction {
  name: string
  label: string
  confirm?: string
  /** The columns it takes as input, each optional. */
  input: string[]
}

/** The list of short strings an addon's handlers store, which is no column. */
export interface CollectionsModelTags {
  label: string
  help?: string
  maxItems: number
  maxLength: number
}

/** The wired addon a collection belongs to, whose handlers read and write it. */
export interface CollectionsModelAddon {
  /** The name it is wired under. */
  name: string
  package: string
}

/** A column of some table that holds the key of a collection's record. */
export interface CollectionLink {
  table: string
  column: string
  /** The collection that table is, for the app's own. */
  collection: string | null
}

export interface CollectionModel {
  /** Also the table's name in `db/tables.ts`, which is its name in queries. */
  name: string
  label: string
  columns: Record<string, CollectionColumn>
  /**
   * The columns that hold the created and the updated date, which the server
   * stamps and no caller writes. An addon's collection has at most the updated one.
   */
  timestamps: CollectionTimestamps
  primaryKey: string
  title: string
  thumbnail?: string
  badge?: string
  /** What a list row carries. */
  listColumns: string[]
  /** What one record carries. */
  readColumns: string[]
  list: {
    /** What a list shows by default. */
    columns: string[]
    /** Every column a list row holds. */
    available: string[]
    /** Every column a filter may name. */
    filter: string[]
    /** Every column a sort may name. */
    sort: string[]
    /** The order a list opens in: `list.initialSort`, empty for an addon. */
    initialSort: { column: string; direction: 'asc' | 'desc' }[]
    search: string[]
  }
  /** The time columns a table has, which every record carries apart from its fields. */
  system: { name: string; kind: 'created' | 'updated' }[]
  /**
   * An addon's handlers filter the collection, and know the operators they
   * were written for, no more.
   */
  basicFilters?: true
  detail: string[]
  submitted: string[]
  groups: { label: string; fields: string[] }[]
  pii: string[]
  create: boolean
  edit: boolean
  delete: boolean
  /** The app's site shows its records to visitors who are not signed in. */
  publicRead: boolean
  /** The tables whose rows point at this collection's records. */
  linkedFrom: CollectionLink[]
  /** The editable fields, in form order. */
  fields: CollectionModelField[]
  /**
   * The columns it reads and does not edit that point at another of the app's
   * collections by its primary key, so a reader can look their titles up.
   */
  readRelations: CollectionModelField[]
  checks: CollectionsModelChecks
  /** Absent for a collection over the app's own table. */
  from?: CollectionsModelAddon
  actions: CollectionsModelAction[]
  tags?: CollectionsModelTags
  /** Tables whose rows are deleted or cleared along with a record. */
  deletesAlso: string[]
}

export interface CollectionsModel {
  collections: CollectionModel[]
}
