/**
 * What `describeCollections` answers for a caller who holds everything. The generated
 * function narrows it to what its caller may do.
 */
import type {
  CollectionDescription,
  CollectionFieldDescription,
  CollectionFilterOperator,
  CollectionSystemFieldDescription,
} from '@pikku/core/collections'
import {
  collectionTimestampKinds,
  collectionTimestampLabels,
} from '../../db/collection-timestamps.js'
import type {
  CollectionColumn,
  CollectionsModel,
  CollectionModel,
} from './collection-model.types.js'
import { columnInput, derivedInput } from './build-collection-model.js'
import { filterOperators } from './collection-columns.js'
import {
  actionFunction,
  createFunction,
  deleteFunction,
  getFunction,
  defaultLabel,
  linksFunction,
  listFunction,
  optionsFields,
  optionsFunction,
  updateFunction,
  uploadFunction,
} from './collection-names.js'

/** What a list request may do with a column. */
const behaviour = (
  collection: CollectionModel,
  column: string
): { filterable?: CollectionFilterOperator[]; sortable?: boolean } => {
  const operators = collection.list.filter.includes(column)
    ? filterOperators(
        collection.columns[column]!,
        columnInput(collection, column),
        collection.basicFilters
      )
    : []
  return {
    ...(operators.length
      ? { filterable: operators as CollectionFilterOperator[] }
      : {}),
    ...(collection.list.sort.includes(column) ? { sortable: true } : {}),
  }
}

const describeSystem = (
  collection: CollectionModel
): CollectionSystemFieldDescription[] => [
  {
    name: collection.primaryKey,
    kind: 'id',
    label: 'Reference number',
    input: columnInput(collection, collection.primaryKey),
    ...behaviour(collection, collection.primaryKey),
  },
  ...collection.system.map(({ name, kind }) => ({
    name,
    kind,
    label: kind === 'created' ? 'Created' : 'Updated',
    input: 'datetime' as const,
    ...(collection.columns[name] ? behaviour(collection, name) : {}),
  })),
]

const describeField = (
  model: CollectionsModel,
  collection: CollectionModel,
  column: CollectionColumn
): CollectionFieldDescription => {
  const field = collection.fields.find((f) => f.name === column.name)
  const readRelation = collection.readRelations.find(
    (relation) => relation.name === column.name
  )
  const input = field?.input ?? readRelation?.input ?? derivedInput(column)
  // A reference that is no relation of the collection is only an id to read.
  const plainReference = !field && !readRelation && input === 'relation'
  const optionsField = optionsFields(collection).find(
    (relation) => relation.name === column.name
  )
  const system = collectionTimestampKinds.find(
    (kind) => collection.timestamps[kind] === column.name && !collection.from
  )
  return {
    name: column.name,
    label: system
      ? collectionTimestampLabels[system]
      : (field?.label ?? defaultLabel(column.name, input)),
    input: plainReference ? 'text' : input,
    editable: field !== undefined,
    required: Boolean(
      field && collection.create && !column.nullable && !column.hasDefault
    ),
    nullable: column.nullable,
    help: field?.help,
    options: column.enum ? [...column.enum] : undefined,
    min: column.min,
    max: column.max,
    maxLength: column.maxLength,
    currency: field?.currency,
    accept: field?.image?.accept,
    maxBytes: field?.image?.maxBytes,
    target: field?.target ?? readRelation?.target,
    uploadFunction:
      field?.image && (collection.create || collection.edit)
        ? uploadFunction(collection.name, column.name)
        : undefined,
    optionsFunction: optionsField
      ? optionsFunction(collection.name, column.name)
      : undefined,
    untrusted: collection.submitted.includes(column.name) || undefined,
    ...behaviour(collection, column.name),
    system,
  }
}

const describeTags = (
  collection: CollectionModel,
  tags: NonNullable<CollectionModel['tags']>
): CollectionFieldDescription => ({
  name: 'tags',
  label: tags.label,
  help: tags.help,
  input: 'tags',
  editable: collection.fields.some((field) => field.name === 'tags'),
  required: false,
  nullable: false,
  maxItems: tags.maxItems,
  maxLength: tags.maxLength,
})

const describeCollection = (
  model: CollectionsModel,
  collection: CollectionModel
): CollectionDescription => {
  const { name } = collection
  const edited = collection.fields.map((field) => field.name)
  const fields = [
    ...edited,
    ...collection.readColumns.filter((column) => !edited.includes(column)),
    ...collection.list.available.filter(
      (column) =>
        !edited.includes(column) && !collection.readColumns.includes(column)
    ),
    ...(collection.tags && !edited.includes('tags') ? ['tags'] : []),
  ]
  return {
    name,
    label: collection.label,
    from: collection.from?.name,
    primaryKey: collection.primaryKey,
    timestamps: collection.from ? {} : collection.timestamps,
    title: collection.title,
    thumbnail: collection.thumbnail,
    badge: collection.badge,
    operations: [
      'read',
      ...(collection.create ? ['create' as const] : []),
      ...(collection.edit ? ['edit' as const] : []),
      ...(collection.delete ? ['delete' as const] : []),
    ],
    functions: {
      list: listFunction(name),
      get: getFunction(name),
      links: collection.linkedFrom.length > 0 ? linksFunction(name) : undefined,
      create: collection.create ? createFunction(name) : undefined,
      update: collection.edit ? updateFunction(name) : undefined,
      delete: collection.delete ? deleteFunction(name) : undefined,
    },
    actions: collection.actions.map((action) => ({
      name: action.name,
      label: action.label,
      function: actionFunction(name, action.name),
      confirm: action.confirm,
      input: action.input.map((column) => ({
        ...describeField(model, collection, collection.columns[column]!),
        editable: true,
        required: false,
      })),
    })),
    list: {
      columns: collection.list.columns,
      available: collection.list.available,
      filter: collection.list.filter,
      sort: collection.list.sort,
      initialSort: collection.list.initialSort,
      search: collection.list.search,
    },
    system: describeSystem(collection),
    detail: collection.detail,
    submitted: collection.submitted,
    groups: collection.groups,
    pii: collection.pii,
    deletesAlso: collection.delete ? collection.deletesAlso : [],
    linkedFrom: collection.linkedFrom.flatMap((link) =>
      link.collection
        ? [{ collection: link.collection, field: link.column }]
        : []
    ),
    fields: fields.map((column) =>
      column === 'tags' && collection.tags
        ? describeTags(collection, collection.tags)
        : describeField(model, collection, collection.columns[column]!)
    ),
  }
}

export const describeCollectionsModel = (
  model: CollectionsModel
): CollectionDescription[] =>
  model.collections.map((collection) => describeCollection(model, collection))
