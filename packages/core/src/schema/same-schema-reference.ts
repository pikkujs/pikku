import type { SchemaRefLike } from '../types/core.types.js'

/** Package-local keys may point to a shared exported declaration. */
export function sameSchemaReference(
  first: string,
  second: string,
  lookup: ReadonlyMap<string, SchemaRefLike>
): boolean {
  if (first === second) return true
  const a = lookup.get(first)
  const b = lookup.get(second)
  return (
    !!a &&
    !!b &&
    a.sourceFile === b.sourceFile &&
    a.variableName === b.variableName
  )
}
