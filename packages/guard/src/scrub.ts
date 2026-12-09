import { scanHtml } from './html.js'
import { scanUnicode, type TextRemovalKind } from './unicode.js'

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export type ScrubOptions = {
  /** Format of strings and JSON keys. Defaults to text. */
  format?: 'text' | 'html'
  /** Input budget in UTF-16 code units, including JSON structure. */
  maxInputLength?: number
  /** Maximum cleaned length in UTF-16 code units (serialized for JSON containers). */
  maxLength?: number
}

export type Removal = {
  kind:
    | TextRemovalKind
    | 'input-limit'
    | 'length-limit'
    | 'depth-limit'
    | 'stability-limit'
    | 'key-collision'
  /** Original keys and indices, from the root to the changed value or key. */
  path: (string | number)[]
  target: 'key' | 'value'
  /** Half-open UTF-16 range in the original string, when applicable. */
  start?: number
  end?: number
  /** Bounded ASCII sample of removed Unicode tag characters. Untrusted data. */
  decoded?: string
}

export type ScrubResult<T extends JsonValue = JsonValue> = {
  content: T
  removals: Removal[]
  omittedRemovals?: number
}

export const DEFAULT_MAX_INPUT_LENGTH = 4 * 1024 * 1024
const DEFAULT_MAX_LENGTH = 256_000
const MAX_DEPTH = 64
const MAX_REMOVALS = 128
const MAX_PASSES = 8
const MAX_SLICES_PER_CHUNK = 1024
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const inputLimit = Symbol('input-limit')
const outputLimit = Symbol('length-limit')
const stabilityLimit = Symbol('stability-limit')
const isLimit = ({ kind }: Removal) => kind.endsWith('-limit')

const removalReport = () => {
  const removals: Removal[] = []
  let omitted = 0
  let hasLimit = false
  return {
    add(
      kind: Removal['kind'],
      path: Removal['path'],
      target: Removal['target'],
      start?: number,
      end?: number,
      decoded?: string
    ) {
      const limit = kind.endsWith('-limit')
      if (removals.length === MAX_REMOVALS) {
        omitted++
        if (!limit || hasLimit) return
        removals.pop()
      }
      hasLimit ||= limit
      removals.push({
        kind,
        path,
        target,
        ...(start === undefined ? {} : { start, end }),
        ...(decoded === undefined ? {} : { decoded }),
      })
    },
    result(content: JsonValue): ScrubResult {
      return {
        content,
        removals,
        ...(omitted ? { omittedRemovals: omitted } : {}),
      }
    },
  }
}

type Report = ReturnType<typeof removalReport>

const stabilizeString = (
  source: string,
  format: ScrubOptions['format'],
  report: Report,
  path: Removal['path'],
  target: Removal['target'],
  originalOffsets: boolean
) => {
  let text = source
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let cursor = 0
    const chunks: string[] = []
    const slices: string[] = []
    const scan = format === 'html' ? scanHtml : scanUnicode
    scan(text, (kind, start, end, decoded) => {
      if (end <= cursor) return
      if (start > cursor) {
        slices.push(text.slice(cursor, start))
        if (slices.length === MAX_SLICES_PER_CHUNK) {
          chunks.push(slices.join(''))
          slices.length = 0
        }
      }
      report.add(
        kind,
        path,
        target,
        pass === 0 && originalOffsets ? Math.max(start, cursor) : undefined,
        pass === 0 && originalOffsets ? end : undefined,
        decoded
      )
      cursor = end
    })
    if (cursor === 0) return text
    slices.push(text.slice(cursor))
    chunks.push(slices.join(''))
    text = chunks.join('')
    if (!text) return text
  }
  throw stabilityLimit
}

const cleanString = (
  source: string,
  format: ScrubOptions['format'],
  report: Report,
  path: Removal['path'],
  target: Removal['target'],
  cap?: number
) => {
  const cleaned = stabilizeString(source, format, report, path, target, true)
  if (cap === undefined || cleaned.length <= cap) return cleaned
  const cut = graphemes.segment(cleaned).containing(cap)!.index
  const originalCut = cleaned.length === source.length ? cut : undefined
  report.add(
    'length-limit',
    path,
    target,
    originalCut,
    originalCut === undefined ? undefined : source.length
  )
  return stabilizeString(
    cleaned.slice(0, cut),
    format,
    report,
    path,
    target,
    false
  )
}

const ownValue = (source: object, key: string | number) => {
  const descriptor = Object.getOwnPropertyDescriptor(source, key)
  if (!descriptor || !('value' in descriptor))
    throw new TypeError('Expected JSON data')
  return descriptor.value as unknown
}

export const isPlainObject = (value: object) => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

const cleanJson = (
  source: unknown,
  inputBudget: number,
  outputBudget: number,
  format: ScrubOptions['format'],
  report: Report
): JsonValue => {
  const ancestors = new Set<object>()
  const spendInput = (n: number) => {
    inputBudget -= n
    if (inputBudget < 0) throw inputLimit
  }
  const spendOutput = (n: number) => {
    outputBudget -= n
    if (outputBudget < 0) throw outputLimit
  }
  const visit = (value: unknown, path: Removal['path']): JsonValue => {
    if (typeof value === 'string') {
      spendInput(value.length + 2)
      const cleaned = cleanString(value, format, report, path, 'value')
      spendOutput(JSON.stringify(cleaned).length)
      return cleaned
    }
    if (
      value === null ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    ) {
      const length = JSON.stringify(value).length
      spendInput(length)
      spendOutput(length)
      return value
    }
    if (typeof value !== 'object' || value === null || ancestors.has(value))
      throw new TypeError('Expected JSON data')
    if (path.length >= MAX_DEPTH) {
      spendInput(4)
      report.add('depth-limit', path, 'value')
      spendOutput(4)
      return null
    }
    spendInput(2)
    spendOutput(2)
    ancestors.add(value)
    try {
      if (Array.isArray(value)) {
        spendInput(Math.max(0, value.length - 1))
        const result: JsonValue[] = []
        for (let i = 0; i < value.length; i++) {
          if (i > 0) spendOutput(1)
          result.push(visit(ownValue(value, i), [...path, i]))
        }
        return result
      }
      if (!isPlainObject(value))
        throw new TypeError('Expected a plain JSON object')
      const entries = new Map<string, JsonValue>()
      let first = true
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue
        spendInput(key.length + (first ? 3 : 4))
        first = false
        const childPath = [...path, key]
        const cleaned = cleanString(key, format, report, childPath, 'key')
        if (entries.has(cleaned)) {
          report.add('key-collision', childPath, 'key', 0, key.length)
          continue
        }
        spendOutput((entries.size > 0 ? 2 : 1) + JSON.stringify(cleaned).length)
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
  const {
    maxInputLength = DEFAULT_MAX_INPUT_LENGTH,
    maxLength = DEFAULT_MAX_LENGTH,
    format = 'text',
  } = options
  const isString = typeof content === 'string'
  if (!Number.isSafeInteger(maxInputLength) || maxInputLength < 0)
    throw new RangeError('maxInputLength must be an integer >= 0')
  if (!Number.isSafeInteger(maxLength) || maxLength < (isString ? 0 : 4)) {
    throw new RangeError(
      'maxLength must be an integer >= 0 for text or >= 4 for JSON'
    )
  }
  const report = removalReport()
  try {
    if (isString) {
      if (content.length > maxInputLength) throw inputLimit
      return report.result(
        cleanString(content, format, report, [], 'value', maxLength)
      )
    }
    return report.result(
      cleanJson(content, maxInputLength, maxLength, format, report)
    )
  } catch (error) {
    if (
      error !== inputLimit &&
      error !== outputLimit &&
      error !== stabilityLimit
    )
      throw error
    const kind =
      error === inputLimit
        ? 'input-limit'
        : error === outputLimit
          ? 'length-limit'
          : 'stability-limit'
    return {
      content: isString ? '' : null,
      removals: [
        {
          kind,
          path: [],
          target: 'value',
          ...(isString ? { start: 0, end: content.length } : {}),
        },
      ],
    }
  }
}

export const reviewText = (content: JsonValue) =>
  typeof content === 'string' ? content : JSON.stringify(content)
export const wasTruncated = (result: ScrubResult) =>
  result.removals.some(isLimit)
