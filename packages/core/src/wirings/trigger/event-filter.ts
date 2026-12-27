import type { Classification } from '../../classification/index.js'

/** The least sensitive level that is taken out; everything more sensitive goes too. */
export type EventFilter = Exclude<Classification, 'public'>

const LEVELS: Classification[] = ['public', 'private', 'pii', 'secret']

type Schema = {
  security?: Classification
  $ref?: string
  properties?: Record<string, Schema>
  items?: Schema
  anyOf?: Schema[]
  oneOf?: Schema[]
  allOf?: Schema[]
  $defs?: Record<string, Schema>
}

export const REMOVED = '[removed]'

// Free text can hold a credential whatever its field is marked as.
const CREDENTIAL =
  /-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)|\b(?:sk-|sk_live_|ghp_|gho_|github_pat_|npm_|xox[abprs]-)[\w-]{12,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*|(?<=\bbearer\s+)[\w.~+/=-]{16,}|(?<=(?:password|passwd|api[_-]?key|secret|token)\s*[:=]\s*['"]?)[^\s'"]{6,}|(?<=:\/\/[^\s/:@]+:)[^\s/@]+(?=@)/gi

/**
 * A copy of `data` holding only what `schema` marks as less sensitive than
 * `filter`. A field without a mark takes its parent's, and one nobody marked,
 * or that the schema does not mention, is taken out.
 */
export const filterEvent = (
  data: unknown,
  root: Schema | undefined,
  filter: EventFilter
): unknown => {
  const limit = LEVELS.indexOf(filter)
  // A level looked up at runtime can be anything: let nothing through then.
  if (limit < 1) throw new Error(`Unknown event filter: ${filter}`)

  const resolve = (schema: Schema | undefined): Schema[] => {
    if (!schema) return []
    if (schema.$ref) {
      const target = schema.$ref.startsWith('#/$defs/')
        ? root?.$defs?.[schema.$ref.slice('#/$defs/'.length)]
        : undefined
      const { $ref: _, ...own } = schema
      return [own, ...resolve(target)]
    }
    const branches = [
      ...(schema.anyOf ?? []),
      ...(schema.oneOf ?? []),
      ...(schema.allOf ?? []),
    ]
    return [schema, ...branches.flatMap(resolve)]
  }

  // `undefined` means taken out.
  const walk = (
    value: unknown,
    schemas: Schema[],
    inherited: number | undefined
  ): unknown => {
    const marks = schemas.flatMap(({ security }) =>
      security ? [LEVELS.indexOf(security)] : []
    )
    // Where a union disagrees the strictest branch wins.
    const level = marks.length ? Math.max(...marks) : inherited
    if (level !== undefined && level >= limit) return undefined
    if (Array.isArray(value)) {
      const items = schemas.flatMap(({ items }) => resolve(items))
      return value
        .map((item) => walk(item, items, level))
        .filter((item) => item !== undefined)
    }
    if (value !== null && typeof value === 'object') {
      const kept = Object.entries(value).flatMap(([key, item]) => {
        const field = schemas.flatMap(({ properties }) =>
          properties && Object.hasOwn(properties, key)
            ? resolve(properties[key])
            : []
        )
        const next = walk(item, field, level)
        return next === undefined ? [] : [[key, next] as const]
      })
      return kept.length || level !== undefined
        ? Object.fromEntries(kept)
        : undefined
    }
    if (level === undefined) return undefined
    return typeof value === 'string'
      ? value.replace(CREDENTIAL, REMOVED)
      : value
  }
  return walk(data, resolve(root), undefined)
}
