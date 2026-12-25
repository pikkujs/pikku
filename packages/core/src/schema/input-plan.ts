/**
 * A query string and an argv array carry numbers as text, and the JSON Schema
 * check runs first — so without this a route declaring `year: number` can never
 * be called at all: `?year=2027` is rejected as `Instance type "string" is
 * invalid` long before zod or the function body get a look at it. The shipped
 * validator is spec-compliant and has no `coerceTypes` of its own, so the
 * conversion has to happen here.
 *
 * The rule is that a coerced value must be the *same* value, not merely a
 * plausible reading of it. So a string converts only if the number it produces
 * prints back as the identical text. That is a stronger test than it looks: it
 * is what stops `9007199254740993` from silently becoming ...92, which is the
 * one failure mode leniency cannot excuse, because a caller who sends an id as
 * a string is usually doing it precisely because the number does not survive a
 * double. It also rules out every reading that quietly rewrites the input —
 * `007`, `+5`, `1e3`, `2027.50`, a padded ` 12 ` — along with the values
 * `Number` invents out of nothing, where `''` and `'  '` both become 0.
 *
 * Anything it rejects is left exactly as it arrived, so the validator reports
 * the value the caller actually sent rather than one this function made up.
 * Erring that way costs a loud 422 on an odd-looking but legal input; erring
 * the other way corrupts data in silence.
 */
const coerceNumeric = (value: string, integer: boolean) => {
  const parsed = Number(value)
  // Rejects NaN and Infinity, both of which would otherwise round-trip through
  // String() unchanged, and neither of which JSON can carry anyway.
  if (!Number.isFinite(parsed)) return value
  if (String(parsed) !== value) return value
  if (integer && !Number.isInteger(parsed)) return value
  return parsed
}

type Property = { type?: unknown; format?: unknown; default?: unknown }
type Coercion = 'array' | 'date-time' | 'integer' | 'number'

const compile = (properties?: Record<string, boolean | Property>) => {
  const defaults: [string, Property][] = []
  const coercions: [string, Coercion][] = []
  for (const key in properties) {
    const property = properties[key]
    if (!property || typeof property === 'boolean') continue
    if ('default' in property) defaults.push([key, property])
    const type = property.type
    if (type === 'array' || type === 'integer' || type === 'number') {
      coercions.push([key, type])
    } else if (type === 'string' && property.format === 'date-time') {
      coercions.push([key, 'date-time'])
    }
  }

  return {
    defaults<T>(data: T): T {
      // A primitive body cannot carry named properties; leave it for the validator
      // to reject rather than reshaping it into something that would pass.
      if (data != null && typeof data !== 'object') return data
      let result = data as Record<string, unknown> | null | undefined
      for (const [key, property] of defaults) {
        // Allocated only once a default is actually found, so a schema without any
        // leaves the caller's data (and its absence) exactly as it was.
        result ??= {}
        if (result[key] === undefined) {
          result[key] = structuredClone(property.default)
        }
      }
      return result as T
    },
    coerce(input: unknown) {
      if (!input || typeof input !== 'object') return
      const data = input as Record<string, unknown>
      for (const [key, type] of coercions) {
        const value = data[key]
        if (typeof value !== 'string') continue
        if (type === 'array') {
          data[key] = value.split(',')
        } else if (type === 'date-time') {
          // Only a value that arrived: `new Date(undefined)` is an Invalid Date and
          // `new Date(null)` is 1970, so an omitted optional property used to be
          // filled in with something the caller never sent.
          data[key] = new Date(value)
        } else {
          data[key] = coerceNumeric(value, type === 'integer')
        }
      }
    },
  }
}

const empty = compile()
const plans = new WeakMap<object, ReturnType<typeof compile>>()

export const invalidateInputPlan = (schema: object) => plans.delete(schema)

export const inputPlan = (schema: Record<string, unknown> | undefined) => {
  if (!schema?.properties) return empty
  let plan = plans.get(schema)
  if (!plan) {
    plan = compile(schema.properties as Record<string, boolean | Property>)
    plans.set(schema, plan)
  }
  return plan
}
