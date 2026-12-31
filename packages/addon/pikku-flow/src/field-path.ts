import { BadRequestError } from '@pikku/core/errors'

type Item = Record<string, unknown>

const isObject = (value: unknown): value is Item =>
  value !== null && typeof value === 'object'

const ownValue = (item: Item, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(item, key) ? item[key] : undefined

/** Refuses `__proto__`: with own properties followed only, a path cannot leave the item. */
const splitPath = (path: string): { parents: string[]; last: string } => {
  const keys = path.split('.')
  if (keys.includes('__proto__')) {
    throw new BadRequestError(`'${path}' is not a field path`)
  }
  return { parents: keys.slice(0, -1), last: keys[keys.length - 1]! }
}

/** Throws when a dotted path leads outside the item. */
export const assertFieldPath = (path: string): void => {
  splitPath(path)
}

/** Reads the field at a dotted path, or undefined when it is not there. */
export const getNestedValue = (item: Item, path: string): unknown => {
  const { parents, last } = splitPath(path)
  let current = item
  for (const key of parents) {
    const next = ownValue(current, key)
    if (!isObject(next)) return undefined
    current = next
  }
  return ownValue(current, last)
}

/** Sets the field at a dotted path, creating the objects on the way to it. */
export const setNestedValue = (
  item: Item,
  path: string,
  value: unknown
): void => {
  const { parents, last } = splitPath(path)
  let current = item
  for (const key of parents) {
    const next = ownValue(current, key)
    current = isObject(next) ? next : ((current[key] = {}) as Item)
  }
  current[last] = value
}

/** Removes the field at a dotted path, if it is there. */
export const deleteNestedValue = (item: Item, path: string): void => {
  const { parents, last } = splitPath(path)
  let current = item
  for (const key of parents) {
    const next = ownValue(current, key)
    if (!isObject(next)) return
    current = next
  }
  delete current[last]
}
