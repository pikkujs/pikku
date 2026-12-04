import { htmlRemovals } from './html.js'
import { unicodeRemovals, type TextRemovalKind } from './unicode.js'

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export type ScrubOptions = {
  /** Format of string values, not JSON keys. Defaults to text. */
  format?: 'text' | 'html'
  /** Maximum output length in UTF-16 code units (serialized for JSON containers). */
  maxLength?: number
}

export type Removal = {
  kind: TextRemovalKind | 'length-limit' | 'depth-limit' | 'key-collision'
  /** Original keys and indices, from the root to the changed value or key. */
  path: (string | number)[]
  target: 'key' | 'value'
  /** Half-open UTF-16 range in the original string, when applicable. */
  start?: number
  end?: number
  /** ASCII representation of removed Unicode tag characters. Untrusted data. */
  decoded?: string
}

export type ScrubResult<T extends JsonValue = JsonValue> = {
  content: T
  removals: Removal[]
}

const DEFAULT_MAX_LENGTH = 256_000
const MAX_DEPTH = 64
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const overBudget = Symbol('overBudget')

const cleanString = (
  source: string,
  format: ScrubOptions['format'],
  removals: Removal[],
  path: Removal['path'],
  target: Removal['target'],
  cap?: number
) => {
  const edits =
    format === 'html' ? htmlRemovals(source) : unicodeRemovals(source)
  const pieces: { text: string; start: number }[] = []
  let cursor = 0
  for (const edit of edits) {
    if (edit.start > cursor)
      pieces.push({ text: source.slice(cursor, edit.start), start: cursor })
    if (edit.end <= cursor) continue
    removals.push({
      ...edit,
      start: Math.max(cursor, edit.start),
      path,
      target,
    })
    cursor = edit.end
  }
  pieces.push({ text: source.slice(cursor), start: cursor })
  const cleaned = pieces.map(({ text }) => text).join('')
  if (cap === undefined || cleaned.length <= cap) return cleaned

  const cut = graphemes.segment(cleaned).containing(cap)!.index
  let remaining = cut
  for (const piece of pieces) {
    if (remaining < piece.text.length) {
      removals.push({
        kind: 'length-limit',
        path,
        target,
        start: piece.start + remaining,
        end: source.length,
      })
      break
    }
    remaining -= piece.text.length
  }
  return cleaned.slice(0, cut)
}

const ownValue = (source: object, key: string | number) => {
  const descriptor = Object.getOwnPropertyDescriptor(source, key)
  if (!descriptor || !('value' in descriptor))
    throw new TypeError('Expected JSON data')
  return descriptor.value as unknown
}

const cleanJson = (
  source: unknown,
  limit: number,
  format: ScrubOptions['format'],
  removals: Removal[]
): JsonValue => {
  let remaining = limit
  const ancestors = new Set<object>()
  const spend = (n: number) => {
    remaining -= n
    if (remaining < 0) throw overBudget
  }
  const visit = (value: unknown, path: Removal['path']): JsonValue => {
    if (typeof value === 'string') {
      const cleaned = cleanString(value, format, removals, path, 'value')
      spend(JSON.stringify(cleaned).length)
      return cleaned
    }
    if (
      value === null ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    ) {
      spend(JSON.stringify(value).length)
      return value
    }
    if (typeof value !== 'object' || value === null || ancestors.has(value))
      throw new TypeError('Expected JSON data')
    if (path.length >= MAX_DEPTH) {
      removals.push({ kind: 'depth-limit', path, target: 'value' })
      spend(4)
      return null
    }
    spend(2)
    ancestors.add(value)
    try {
      if (Array.isArray(value)) {
        const result: JsonValue[] = []
        for (let i = 0; i < value.length; i++) {
          if (i > 0) spend(1)
          result.push(visit(ownValue(value, i), [...path, i]))
        }
        return result
      }
      const proto: unknown = Object.getPrototypeOf(value)
      if (proto !== null && proto !== Object.prototype)
        throw new TypeError('Expected a plain JSON object')
      const entries = new Map<string, JsonValue>()
      for (const key of Object.keys(value)) {
        const childPath = [...path, key]
        const cleaned = cleanString(key, 'text', removals, childPath, 'key')
        if (entries.has(cleaned)) {
          removals.push({
            kind: 'key-collision',
            path: childPath,
            target: 'key',
            start: 0,
            end: key.length,
          })
          continue
        }
        spend((entries.size > 0 ? 2 : 1) + JSON.stringify(cleaned).length)
        entries.set(cleaned, visit(ownValue(value, key), childPath))
      }
      return Object.fromEntries(entries)
    } finally {
      ancestors.delete(value)
    }
  }
  return visit(source, [])
}

export function scrub(
  content: string,
  options?: ScrubOptions
): ScrubResult<string>
export function scrub(content: unknown, options?: ScrubOptions): ScrubResult
export function scrub(
  content: unknown,
  options: ScrubOptions = {}
): ScrubResult {
  const { maxLength = DEFAULT_MAX_LENGTH, format = 'text' } = options
  const isString = typeof content === 'string'
  if (!Number.isSafeInteger(maxLength) || maxLength < (isString ? 0 : 4)) {
    throw new RangeError(
      'maxLength must be an integer >= 0 for text or >= 4 for JSON'
    )
  }
  const removals: Removal[] = []
  if (isString)
    return {
      content: cleanString(content, format, removals, [], 'value', maxLength),
      removals,
    }
  try {
    return {
      content: cleanJson(content, maxLength, format, removals),
      removals,
    }
  } catch (error) {
    if (error !== overBudget) throw error
    return {
      content: null,
      removals: [{ kind: 'length-limit', path: [], target: 'value' }],
    }
  }
}

export const reviewText = (content: JsonValue) =>
  typeof content === 'string' ? content : JSON.stringify(content)
export const wasTruncated = (result: ScrubResult) =>
  result.removals.some(
    ({ kind }) => kind === 'length-limit' || kind === 'depth-limit'
  )
