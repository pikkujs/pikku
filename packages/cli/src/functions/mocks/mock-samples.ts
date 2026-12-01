/** Real answers seen by the dev server, kept in memory only (never written to disk), and the shapes the generated scenarios give them. */

export const MAX_SAMPLE_BYTES = 200 * 1024
export const MAX_SAMPLES = 300
export const MANY_COUNT = 50

/** A JSON-safe deep clone of `value`, or `undefined` when it is not JSON or is over `MAX_SAMPLE_BYTES`. */
const cloneJson = (value: unknown): unknown => {
  try {
    const text = JSON.stringify(value)
    if (text === undefined || text.length > MAX_SAMPLE_BYTES) return undefined
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The latest real answer of each function, least recently used evicted past `MAX_SAMPLES`. */
export const createSampleStore = () => {
  const samples = new Map<string, unknown>()
  return {
    remember(functionName: string, body: unknown): void {
      const clone = cloneJson(body)
      if (clone === undefined || clone === null) return
      samples.delete(functionName)
      samples.set(functionName, clone)
      if (samples.size > MAX_SAMPLES)
        samples.delete(samples.keys().next().value as string)
    },
    /** A fresh copy of the sample, which marks it recently used. */
    get(functionName: string): unknown {
      if (!samples.has(functionName)) return undefined
      const value = samples.get(functionName)
      samples.delete(functionName)
      samples.set(functionName, value)
      return cloneJson(value)
    },
    has: (functionName: string) => samples.has(functionName),
    size: () => samples.size,
    clear: () => samples.clear(),
  }
}

export type SampleStore = ReturnType<typeof createSampleStore>

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const IDENTIFYING =
  /^(id|key|slug|name|title|path|email|sourceid|userid)$|(id|key|slug)$/i

/** A copy's identifying fields made different from the first's, at any depth (a name nested in a card is a name too); an email keeps its form. */
const renumber = (value: unknown, round: number): unknown => {
  const suffix = ` ${round + 1}`
  if (Array.isArray(value)) return value.map((item) => renumber(item, round))
  if (!isObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([field, item]) => {
      if (typeof item === 'string' && IDENTIFYING.test(field))
        return [
          field,
          /email/i.test(field) && item.includes('@')
            ? item.replace('@', `+${round + 1}@`)
            : item + suffix,
        ]
      return [field, renumber(item, round)]
    })
  )
}

const grow = (items: unknown[]): unknown[] =>
  Array.from({ length: MANY_COUNT }, (_, index) => {
    const copy = structuredClone(items[index % items.length])
    const round = Math.floor(index / items.length)
    if (round === 0) return copy
    return typeof copy === 'string'
      ? copy + ` ${round + 1}`
      : renumber(copy, round)
  })

const emptied = (value: unknown): unknown =>
  Array.isArray(value)
    ? []
    : isObject(value)
      ? Object.fromEntries(
          Object.entries(value).map(([key, item]) => [key, emptied(item)])
        )
      : value

/** The sample with every array emptied, whatever its depth. */
export const emptySample = (sample: unknown): unknown => emptied(sample)

/**
 * The sample with its arrays (the root one, or those at the top level or one level down in a top-level object) grown to
 * `MANY_COUNT` items; `undefined` when the sample has arrays but none holds an item to copy.
 */
export const manySample = (sample: unknown): unknown => {
  let found = 0
  let grown = 0
  const visit = (value: unknown, depth: number): unknown => {
    if (Array.isArray(value)) {
      found++
      if (!value.length) return value
      grown++
      return grow(value)
    }
    if (isObject(value) && depth < 2)
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          visit(item, depth + 1),
        ])
      )
    return value
  }
  const body = visit(sample, 0)
  return found > 0 && grown === 0 ? undefined : body
}
