import type { Codemod } from './types.js'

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
 * `z.object(` becomes `z.strictObject(` inside every exported schema with `input`
 * in its name (`BookInput`, `greetInputSchema`), which is how a function's input
 * is named. Outputs and schemas
 * named otherwise are left alone, and `z.looseObject` stays as written: it is a
 * choice. What this misses, `strictObjects` reports (PKU494).
 */
export const strictObjects: Codemod = {
  id: 'strict-objects',
  description:
    'Rewrite z.object to z.strictObject in exported input schemas, so an input refuses keys it does not declare.',
  transform: (source) => {
    if (!/\bz\s*\.object\(/.test(source)) return source
    const declaration = /\bexport\s+const\s+\w*[Ii]nput\w*\b[^=\n]*=/g
    let out = ''
    let cursor = 0
    for (let match; (match = declaration.exec(source));) {
      const start = match.index + match[0].length
      const end = declarationEnd(source, start)
      out +=
        source.slice(cursor, start) +
        source
          .slice(start, end)
          .replace(/\bz(\s*)\.object\(/g, 'z$1.strictObject(')
      cursor = end
      declaration.lastIndex = end
    }
    return out + source.slice(cursor)
  },
}
