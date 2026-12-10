/**
 * Where an exported `…Input` schema declaration ends: the first newline at
 * bracket depth 0 that is not followed by a chained call (`.refine(...)`).
 */
const declarationEnd = (source: string, from: number): number => {
  let depth = 0
  let quote: string | undefined
  for (let i = from; i < source.length; i++) {
    const c = source[i]!
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = undefined
      continue
    }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === '\n' && depth <= 0) {
      const next = /^\s*(\S)/.exec(source.slice(i + 1))?.[1]
      if (next !== '.') return i
    }
  }
  return source.length
}

/**
 * `z.object(` becomes `z.strictObject(` inside the declaration of `variable`,
 * the input schema the inspector found holding objects that are not strict.
 * The inspector says which schema and where, so nothing is guessed from a name.
 * Safe to run again, and `z.looseObject` stays as written: it is a choice.
 */
export const strictenSchema = (source: string, variable: string): string => {
  const declaration = new RegExp(
    `\\bconst\\s+${variable.replace(/[$]/g, '\\$')}\\b[^=\\n]*=`
  )
  const match = declaration.exec(source)
  if (!match) return source
  const start = match.index + match[0].length
  const end = declarationEnd(source, start)
  return (
    source.slice(0, start) +
    source
      .slice(start, end)
      .replace(/\bz(\s*)\.object\(/g, 'z$1.strictObject(') +
    source.slice(end)
  )
}
