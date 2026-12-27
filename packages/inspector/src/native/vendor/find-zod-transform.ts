/**
 * Locate a `.transform()` anywhere inside a Zod schema.
 *
 * A transform is why a schema cannot be a function's `input`: the value the
 * caller sends and the value the function receives are different, and a wire
 * contract has to describe one shape. Zod says so twice, in two different
 * places, and neither says it usefully on its own — `toJSONSchema` with
 * `unrepresentable: 'any'` quietly yields `{}`, a schema that accepts
 * everything, and `zodToTypeText` prints the input side of the pipe, which is
 * not the shape the function receives. Finding it up front lets the diagnostic
 * name the schema, the path, and the call.
 *
 * Zod 4 models `x.transform(fn)` as a `pipe` whose `out` is a `transform`, so
 * the walk looks for that node rather than for the method.
 */

/** Max nodes visited, so a pathological or cyclic schema cannot hang the walk. */
const MAX_NODES = 10_000

interface ZodNode {
  _zod?: { def?: Record<string, any> }
}

const isNode = (value: unknown): value is ZodNode =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as ZodNode)._zod?.def?.type === 'string'

/**
 * The path to the first `.transform()` found — `''` when the transform is the
 * schema itself, `'.user.email'` when it is nested — or `undefined` when there
 * is none.
 */
export function findZodTransform(schema: unknown): string | undefined {
  return collectZodNodes(schema, (def) => def.type === 'transform', true)[0]
}

/**
 * The paths of every `z.date()` in a schema. JSON has no date, so one in a
 * function's `input` can only be fed text, which it refuses; `z.coerce.date()`
 * reads the text. A coercing date is not reported.
 */
export function findZodDates(schema: unknown): string[] {
  return collectZodNodes(schema, (def) => def.type === 'date' && !def.coerce)
}

/**
 * The paths of every object that is not `z.strictObject`: one that strips
 * unknown keys (`z.object`) or keeps them (`z.looseObject`).
 */
export function findZodOpenObjects(schema: unknown): string[] {
  return collectZodNodes(
    schema,
    (def) => def.type === 'object' && def.catchall?._zod?.def?.type !== 'never'
  )
}

function collectZodNodes(
  schema: unknown,
  matches: (def: Record<string, any>) => boolean,
  firstOnly = false
): string[] {
  const seen = new Set<unknown>()
  const found: string[] = []
  let budget = MAX_NODES

  const walk = (node: unknown, path: string): void => {
    if (budget-- <= 0 || !isNode(node) || seen.has(node)) return
    if (firstOnly && found.length > 0) return
    seen.add(node)

    const def = node._zod!.def!
    if (matches(def)) found.push(path)

    const children: Array<[unknown, string]> = []
    switch (def.type) {
      case 'object':
      case 'interface':
        for (const [key, child] of Object.entries(def.shape ?? {})) {
          children.push([child, `${path}.${key}`])
        }
        break
      case 'array':
      case 'set':
        children.push([def.element, `${path}[]`])
        break
      case 'tuple':
        for (const [i, child] of (def.items ?? []).entries()) {
          children.push([child, `${path}[${i}]`])
        }
        if (def.rest) children.push([def.rest, `${path}[]`])
        break
      case 'union':
        for (const [i, child] of (def.options ?? []).entries()) {
          children.push([child, `${path}|${i}`])
        }
        break
      case 'intersection':
        children.push([def.left, path], [def.right, path])
        break
      case 'record':
      case 'map':
        children.push(
          [def.keyType, `${path}[key]`],
          [def.valueType, `${path}[]`]
        )
        break
      case 'pipe':
        // `.transform()` itself: report the pipe's own path, not `out`'s.
        children.push([def.in, path], [def.out, path])
        break
      default:
        // optional, nullable, default, prefault, nonoptional, readonly, catch,
        // promise, lazy, success — every wrapper Zod spells `innerType`.
        if (def.innerType) children.push([def.innerType, path])
        if (def.getter) {
          try {
            children.push([def.getter(), path])
          } catch {
            // A lazy schema that cannot be forced tells us nothing; skip it.
          }
        }
    }

    for (const [child, childPath] of children) walk(child, childPath)
  }

  walk(schema, '')
  return found
}
