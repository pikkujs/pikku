export type GeneratedScenario = 'healthy' | 'empty' | 'many'

type Schema = Record<string, any>

/** FNV-1a, so a function name and scenario always give the same seed. */
export const seedOf = (text: string): number => {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  }
  return hash >>> 0
}

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Field names that say more than the schema does, matched on the lower-cased name. */
const HINTS: Array<[RegExp, Schema]> = [
  [/email/, { faker: 'internet.email' }],
  [/^(full)?name$|^displayname$/, { faker: 'person.fullName' }],
  [/^first.?name$/, { faker: 'person.firstName' }],
  [/^last.?name$/, { faker: 'person.lastName' }],
  [
    /(created|updated|deleted|expires|started|finished).*(at|on)$|^date$|timestamp$/,
    { format: 'date-time' },
  ],
  [/url$|^website$|^link$/, { faker: 'internet.url' }],
  [/phone/, { faker: 'phone.number' }],
  [/^city$/, { faker: 'location.city' }],
  [/^country$/, { faker: 'location.country' }],
  [/^(title|label)$/, { faker: 'lorem.words' }],
  [/^(description|summary|body|message|notes?)$/, { faker: 'lorem.sentence' }],
  [/(^id$|id$)/, { format: 'uuid' }],
]

const isNullable = (schema: Schema): Schema | undefined => {
  const alternatives: Schema[] | undefined = schema.anyOf ?? schema.oneOf
  if (Array.isArray(alternatives))
    return alternatives.find((a) => a?.type === 'null')
  if (Array.isArray(schema.type) && schema.type.includes('null'))
    return { type: 'null' }
  return undefined
}

const REF = /^#\/(?:definitions|\$defs)\/(.+)$/

/**
 * Replaces every local `$ref` with a copy of what it names, and drops the
 * definitions. json-schema-faker's own clean-up pass fails on an array whose
 * elements are a `$ref` holding an empty object, so it is never given a `$ref`.
 * A type met again inside itself more than twice becomes `{}`.
 */
const inlineRefs = (root: Schema): Schema => {
  const definitions: Schema = root.definitions ?? root.$defs ?? {}
  const walk = (node: any, stack: string[]): any => {
    if (Array.isArray(node)) return node.map((n) => walk(n, stack))
    if (!node || typeof node !== 'object') return node
    const name =
      typeof node.$ref === 'string' ? REF.exec(node.$ref)?.[1] : undefined
    if (name !== undefined) {
      if (stack.filter((s) => s === name).length >= 2 || !definitions[name])
        return {}
      return walk(definitions[name], [...stack, name])
    }
    const out: Schema = {}
    for (const [key, value] of Object.entries(node)) {
      if (key === 'definitions' || key === '$defs' || key === '$schema')
        continue
      out[key] =
        key === 'properties' && value && typeof value === 'object'
          ? Object.fromEntries(
              Object.entries(value).map(([k, v]) => [k, walk(v, stack)])
            )
          : walk(value, stack)
    }
    return out
  }
  return walk(root, [])
}

/** The `[minItems, maxItems]` an array gets: the scenario's choice, held inside what the schema declares. */
const itemBounds = (
  declaredMin: unknown,
  declaredMax: unknown,
  scenario: GeneratedScenario,
  insideArray: boolean
): [number, number] => {
  const lo =
    typeof declaredMin === 'number' && declaredMin > 0 ? declaredMin : 0
  const hi =
    typeof declaredMax === 'number' ? Math.max(declaredMax, 0) : undefined
  const fit = (n: number) => Math.max(lo, Math.min(n, hi ?? n))
  if (scenario === 'empty') return [lo, fit(lo)]
  if (scenario === 'many' && !insideArray) return [fit(50), fit(50)]
  const min = declaredMin === undefined ? fit(2) : lo
  return [Math.min(min, hi ?? min), fit(Math.max(4, min))]
}

/** Shapes the schema for the scenario and adds name hints. Returns a copy. */
const prepare = (input: Schema, scenario: GeneratedScenario): Schema => {
  // `insideArray`: the node is below an array, so `many` leaves it at the normal size.
  const walk = (schema: any, name?: string, insideArray = false): any => {
    if (Array.isArray(schema))
      return schema.map((s) => walk(s, undefined, insideArray))
    if (!schema || typeof schema !== 'object') return schema
    if (scenario === 'empty') {
      const nothing = isNullable(schema)
      if (nothing) return nothing
    }
    // A union is generated as its first member that is not null: json-schema-faker's
    // clean-up pass fails on an array reached through a union, which has no `items` of its own.
    const union: Schema[] | undefined = schema.anyOf ?? schema.oneOf
    if (Array.isArray(union) && union.length > 0) {
      const { anyOf, oneOf, ...rest } = schema
      const first = union.find((a) => a?.type !== 'null') ?? union[0]
      return walk({ ...rest, ...first }, name, insideArray)
    }
    const below = insideArray || schema.type === 'array'
    const out: Schema = {}
    for (const [key, value] of Object.entries(schema)) {
      if (key === 'properties' && value && typeof value === 'object') {
        out[key] = Object.fromEntries(
          Object.entries(value as Schema).map(([k, v]) => [
            k,
            walk(v, k, below),
          ])
        )
      } else if (
        key === 'enum' ||
        key === 'const' ||
        key === 'default' ||
        key === 'required'
      ) {
        out[key] = value
      } else {
        out[key] = walk(value, undefined, below)
      }
    }
    if (out.type === 'array') {
      // The schema's own bounds always hold: never above its maxItems, never below its minItems.
      const [min, max] = itemBounds(
        schema.minItems,
        schema.maxItems,
        scenario,
        insideArray
      )
      out.minItems = min
      out.maxItems = max
    }
    // Nothing to count when there is nothing: a count, total or size is 0, not a random number.
    if (
      scenario === 'empty' &&
      (out.type === 'number' || out.type === 'integer') &&
      name &&
      !out.enum &&
      !out.const &&
      (out.minimum === undefined || out.minimum <= 0) &&
      /(count|total|size|length|number|amount)/i.test(name)
    ) {
      out.enum = [0]
    }
    if (
      out.type === 'string' &&
      name &&
      !out.format &&
      !out.enum &&
      !out.faker &&
      !out.pattern
    ) {
      const hint = HINTS.find(([pattern]) => pattern.test(name.toLowerCase()))
      if (hint) Object.assign(out, hint[1])
    }
    return out
  }
  return walk(inlineRefs(input))
}

const ID_STYLE = /^id$|Id$|_id$/

/**
 * Copies a scalar of the request into the answer where a top-level field has the same name and type. For a
 * top-level array, only into the items' field named by an id-style input (`projectId`), never into nested fields.
 */
export const echoInput = (answer: unknown, input: unknown): unknown => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return answer
  const scalars = Object.entries(input as Record<string, unknown>).filter(
    ([, v]) => ['string', 'number', 'boolean'].includes(typeof v)
  )
  const copy = (value: unknown, only: (key: string) => boolean): void => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    const record = value as Record<string, unknown>
    for (const [key, v] of scalars) {
      if (
        only(key) &&
        Object.hasOwn(record, key) &&
        typeof record[key] === typeof v
      )
        record[key] = v
    }
  }
  if (Array.isArray(answer))
    for (const item of answer) copy(item, (key) => ID_STYLE.test(key))
  else copy(answer, () => true)
  return answer
}

let loaded: Promise<{ jsf: any; faker: any }> | undefined

/** Loaded on the first request, so a process that never serves a mock never loads faker. */
const load = () =>
  (loaded ??= (async () => {
    const [jsfModule, { faker }] = await Promise.all([
      import('json-schema-faker'),
      import('@faker-js/faker'),
    ])
    const JSONSchemaFaker: any =
      (jsfModule as any).JSONSchemaFaker ??
      (jsfModule as any).default?.JSONSchemaFaker ??
      (jsfModule as any).default
    JSONSchemaFaker.extend('faker', () => faker)
    return { jsf: JSONSchemaFaker, faker }
  })())

export interface GenerateInput {
  schema: Schema
  scenario: GeneratedScenario
  seed: number
  input?: unknown
}

/** A plain fake answer for the schema, the same every time for the same seed. */
export const generateAnswer = async ({
  schema,
  scenario,
  seed,
  input,
}: GenerateInput): Promise<unknown> => {
  const { jsf, faker } = await load()
  faker.seed(seed)
  jsf.option({
    random: mulberry32(seed),
    alwaysFakeOptionals: true,
    useDefaultValue: false,
    refDepthMax: 2,
    failOnInvalidTypes: false,
    failOnInvalidFormat: false,
  })
  const answer = jsf.generate(prepare(schema, scenario))
  return echoInput(answer, input)
}
