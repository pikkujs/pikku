import type { CollectionInputKind } from '@pikku/core/collections'
import type { CollectionModel } from './collection-model.types.js'

export const pascal = (name: string): string =>
  name.charAt(0).toUpperCase() + name.slice(1)

/** `priceMinor` and `price_minor` read as `Price minor`. */
export const humanise = (name: string): string => {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_+/g, ' ')
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const LABEL_ENDINGS: Partial<Record<CollectionInputKind, RegExp>> = {
  relation: /(?<=[a-z0-9])Id$|_id$/,
  money:
    /(?<=[a-z0-9])(?:MinorUnits|Minor|Cents)$|_(?:minor_units|minor|cents)$/,
  image: /(?<=[a-z0-9])(?:Key|Url|Path)$|_(?:key|url|path)$/,
}

/**
 * The label a field gets when the app gives none: the column, humanised, less
 * the ending that names how it is stored, which a person editing the page has
 * no use for: `pageId` is Page, `amountMinor` is Amount, `imageUrl` is Image.
 */
export const defaultLabel = (
  column: string,
  input?: CollectionInputKind
): string => {
  const ending = input ? LABEL_ENDINGS[input] : undefined
  const trimmed = ending ? column.replace(ending, '') : column
  return humanise(trimmed === '' ? column : trimmed)
}

export const DESCRIBE_FUNCTION = 'describeCollections'

export const listFunction = (collection: string) =>
  `listCollection${pascal(collection)}`
export const getFunction = (collection: string) =>
  `getCollection${pascal(collection)}`
export const createFunction = (collection: string) =>
  `createCollection${pascal(collection)}`
export const updateFunction = (collection: string) =>
  `updateCollection${pascal(collection)}`
export const deleteFunction = (collection: string) =>
  `deleteCollection${pascal(collection)}`
export const uploadFunction = (collection: string, field: string) =>
  `createCollection${pascal(collection)}${pascal(field)}Upload`
export const linksFunction = (collection: string) =>
  `countCollection${pascal(collection)}Links`
export const actionFunction = (collection: string, action: string) =>
  `runCollection${pascal(collection)}${pascal(action)}`
export const optionsFunction = (collection: string, field: string) =>
  `searchCollection${pascal(collection)}${pascal(field)}Options`

/**
 * The relations a collection has an options function for: those it edits, while
 * it writes, and those it only reads.
 */
export const optionsFields = (collection: CollectionModel) => [
  ...(collection.create || collection.edit
    ? collection.fields.filter((field) => field.input === 'relation')
    : []),
  ...collection.readRelations,
]

/** Every function a collection gets, which is none for a disabled operation. */
export const collectionFunctionNames = (
  collection: CollectionModel
): string[] => {
  const { name } = collection
  const writes = collection.create || collection.edit
  return [
    listFunction(name),
    getFunction(name),
    ...(collection.linkedFrom.length > 0 ? [linksFunction(name)] : []),
    ...(collection.create ? [createFunction(name)] : []),
    ...(collection.edit ? [updateFunction(name)] : []),
    ...(collection.delete ? [deleteFunction(name)] : []),
    ...collection.actions.map((action) => actionFunction(name, action.name)),
    ...collection.fields.flatMap((field) =>
      writes && field.image ? [uploadFunction(name, field.name)] : []
    ),
    ...optionsFields(collection).map((field) =>
      optionsFunction(name, field.name)
    ),
  ]
}
