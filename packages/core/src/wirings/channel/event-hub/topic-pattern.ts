const WILDCARD = /\$\{(string|number)\}/g

type Part = { literal: string } | { wildcard: 'string' | 'number' }

const parse = (pattern: string): Part[] => {
  const parts: Part[] = []
  let last = 0
  for (const match of pattern.matchAll(WILDCARD)) {
    if (match.index > last)
      parts.push({ literal: pattern.slice(last, match.index) })
    parts.push({ wildcard: match[1] as 'string' | 'number' })
    last = match.index + match[0].length
  }
  if (last < pattern.length) parts.push({ literal: pattern.slice(last) })
  return parts
}

const escape = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const compiled = new Map<string, RegExp>()

const compile = (pattern: string): RegExp => {
  let regex = compiled.get(pattern)
  if (!regex) {
    const source = parse(pattern)
      .map((part) =>
        'literal' in part
          ? escape(part.literal)
          : part.wildcard === 'number'
            ? '-?\\d+(?:\\.\\d+)?'
            : '[\\s\\S]*'
      )
      .join('')
    regex = new RegExp(`^${source}$`)
    compiled.set(pattern, regex)
  }
  return regex
}

/**
 * Whether `topic` is one of the strings `pattern` describes. A pattern is a
 * topic written the way a TypeScript template literal type spells it:
 * `order:${string}` matches `order:` followed by any text. Both ends are anchored.
 */
export const matchesTopicPattern = (pattern: string, topic: string): boolean =>
  compile(pattern).test(topic)
