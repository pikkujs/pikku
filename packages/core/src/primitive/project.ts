export type Field<K extends string> = { from: K } | { wrap: K }
export type Projected<C, M> = {
  [K in keyof M]: M[K] extends { from: infer F extends keyof C }
    ? C[F]
    : M[K] extends { wrap: infer F extends keyof C }
      ? [C[F]]
      : never
}

/** Words for people. A mapped one may be left out of a declaration. */
const OPTIONAL = new Set(['title', 'description'])

/** Apply exactly the same bindings to runtime values and to inspector references. */
export function projectSystem<
  C extends object,
  D extends object,
  M extends Record<string, Field<keyof C & string>>,
>(config: C, defaults: D, map: M): D & Projected<C, M> {
  const values: Record<string, unknown> = Object.assign(
    Object.create(null),
    defaults
  )
  for (const [key, field] of Object.entries(map)) {
    const source = 'from' in field ? field.from : field.wrap
    if (Object.hasOwn(values, key))
      throw new Error(`Duplicate system binding: ${key}`)
    const absent = !Object.hasOwn(config, source)
    if (absent && OPTIONAL.has(key)) continue
    if (absent) throw new Error(`Missing primitive field: ${source}`)
    values[key] = 'from' in field ? config[source] : [config[source]]
  }
  if (
    !Array.isArray(values.requires) ||
    !Array.isArray(values.produces) ||
    Boolean(values.func) === Boolean(values.workflow)
  ) {
    throw new Error(
      'A system requires component lists and exactly one func or workflow'
    )
  }
  return { ...values } as D & Projected<C, M>
}
