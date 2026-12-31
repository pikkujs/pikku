import { AUTH_PLUGIN_RECIPES } from './recipes.js'
import { CORE_AUTH_SECTIONS, type AuthOption } from './options.js'

/*
 * A source editor for the `pikkuBetterAuth(...)` file: turns a better-auth
 * plugin on or off, or changes one plugin option, as a deterministic text edit.
 *
 * Dependency-free on purpose (no better-auth, no TypeScript compiler): it is
 * loaded from `@pikku/code-edit/auth-source-edit` by tools that only have the
 * project's installed copy. It scans tokens — strings, template literals,
 * comments and regular expressions are skipped, brackets are matched — rather
 * than running a regex over the file, and refuses with a precise reason when the
 * file is not shaped the way it expects.
 */

export type EditFailureReason =
  | 'no-factory'
  | 'no-better-auth-call'
  | 'no-plugins-array'
  | 'ambiguous'
  | 'spread-entry'
  | 'options-not-object'
  | 'not-literal'
  | 'unknown-option'
  | 'invalid-value'
  | 'no-services-param'
  | 'not-found'

export type EditFailure = {
  ok: false
  reason: EditFailureReason
  detail: string
}

/** The recipe fields the editor needs. The full recipe lives in `auth-plugin-recipes.ts`. */
export interface EditableRecipe {
  factory: string
  imports: Array<{ from: string; names: string[] }>
  call: string
  services: string[]
}

const fail = (reason: EditFailureReason, detail: string): EditFailure => ({
  ok: false,
  reason,
  detail,
})

/* ------------------------------------------------------------------ scanning */

const IDENT_PART = /[A-Za-z0-9_$]/
const REGEX_PRECEDERS = new Set([
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  '}',
  ';',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
  '~',
  '^',
])
const REGEX_KEYWORDS = new Set([
  'return',
  'typeof',
  'case',
  'of',
  'in',
  'void',
  'delete',
  'throw',
  'new',
  'else',
  'do',
])

/**
 * A mask the length of the source: `true` where a character is code, `false`
 * inside strings, template text, comments and regular expressions (the
 * delimiters of a string count as non-code too).
 */
const codeMask = (source: string): boolean[] & { comment: boolean[] } => {
  const n = source.length
  const code = Object.assign(new Array<boolean>(n).fill(true), {
    comment: new Array<boolean>(n).fill(false),
  })
  const braceStack: Array<'tpl' | 'brace'> = []
  let i = 0
  let lastSignificant = ''
  let lastWord = ''

  const markOff = (from: number, to: number) => {
    for (let k = from; k < to && k < n; k++) code[k] = false
  }

  const scanTemplate = (start: number): number => {
    // `start` is just after the opening backtick or the closing brace of `${}`.
    let k = start
    while (k < n) {
      const ch = source[k]
      if (ch === '\\') {
        k += 2
        continue
      }
      if (ch === '`') {
        markOff(start - 1 < 0 ? 0 : start - 1, k + 1)
        return k + 1
      }
      if (ch === '$' && source[k + 1] === '{') {
        markOff(start - 1 < 0 ? 0 : start - 1, k + 2)
        braceStack.push('tpl')
        return k + 2
      }
      k++
    }
    markOff(start - 1, n)
    return n
  }

  while (i < n) {
    const ch = source[i]
    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i)
      const stop = end === -1 ? n : end
      markOff(i, stop)
      for (let k = i; k < stop; k++) code.comment[k] = true
      i = stop
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end === -1 ? n : end + 2
      markOff(i, stop)
      for (let k = i; k < stop; k++) code.comment[k] = true
      i = stop
      continue
    }
    if (ch === '"' || ch === "'") {
      let k = i + 1
      while (k < n && source[k] !== ch && source[k] !== '\n') {
        k += source[k] === '\\' ? 2 : 1
      }
      markOff(i, k + 1)
      i = k + 1
      lastSignificant = ch
      lastWord = ''
      continue
    }
    if (ch === '`') {
      i = scanTemplate(i + 1)
      lastSignificant = '`'
      lastWord = ''
      continue
    }
    if (ch === '{') {
      braceStack.push('brace')
    } else if (ch === '}') {
      const top = braceStack.pop()
      if (top === 'tpl') {
        // Back into template text.
        code[i] = false
        i = scanTemplate(i + 1)
        lastSignificant = '`'
        lastWord = ''
        continue
      }
    } else if (ch === '/') {
      const regexAllowed =
        lastSignificant === '' ||
        REGEX_PRECEDERS.has(lastSignificant) ||
        REGEX_KEYWORDS.has(lastWord)
      if (regexAllowed) {
        let k = i + 1
        let inClass = false
        while (k < n && source[k] !== '\n') {
          const c = source[k]
          if (c === '\\') {
            k += 2
            continue
          }
          if (c === '[') inClass = true
          else if (c === ']') inClass = false
          else if (c === '/' && !inClass) break
          k++
        }
        k++
        while (k < n && IDENT_PART.test(source[k])) k++
        markOff(i, k)
        i = k
        lastSignificant = '/'
        lastWord = ''
        continue
      }
    }
    if (!/\s/.test(ch)) {
      if (IDENT_PART.test(ch)) {
        if (!IDENT_PART.test(source[i - 1] ?? ' ')) lastWord = ''
        lastWord += ch
        lastSignificant = 'a'
      } else {
        lastWord = ''
        lastSignificant = ch
      }
    }
    i++
  }
  return code
}

const OPEN = '([{'
const CLOSE = ')]}'

/** Index of the bracket closing the one at `open`, or -1. */
const matchClose = (source: string, code: boolean[], open: number): number => {
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (!code[i]) continue
    const ch = source[i]
    if (OPEN.includes(ch)) depth++
    else if (CLOSE.includes(ch)) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

const skipSpace = (source: string, code: boolean[], from: number): number => {
  let i = from
  while (i < source.length && (!code[i] || /\s/.test(source[i]))) {
    // Non-code is comments or literals: only skip comment runs, which start with a slash.
    if (!code[i] && !/\s/.test(source[i]) && source[i] !== '/') break
    i++
  }
  return i
}

/** Code positions of `name(` calls (whole identifier), as the index of `(`. */
const findCalls = (
  source: string,
  code: boolean[],
  name: string,
  from = 0,
  to = source.length
): number[] => {
  const found: number[] = []
  let at = source.indexOf(name, from)
  while (at !== -1 && at < to) {
    const before = source[at - 1] ?? ' '
    const after = at + name.length
    if (code[at] && !IDENT_PART.test(before) && before !== '.') {
      const open = skipSpace(source, code, after)
      if (source[open] === '(' && code[open]) found.push(open)
    }
    at = source.indexOf(name, at + 1)
  }
  return found
}

/** Depth-1 comma split of `(from, to)` exclusive, as segments `[start, end)` and the comma index (or -1). */
const splitTopLevel = (
  source: string,
  code: boolean[],
  from: number,
  to: number
) => {
  const segments: Array<{ start: number; end: number; comma: number }> = []
  let depth = 0
  let start = from
  for (let i = from; i < to; i++) {
    if (!code[i]) continue
    const ch = source[i]
    if (OPEN.includes(ch)) depth++
    else if (CLOSE.includes(ch)) depth--
    else if (ch === ',' && depth === 0) {
      segments.push({ start, end: i, comma: i })
      start = i + 1
    }
  }
  segments.push({ start, end: to, comma: -1 })
  return segments
}

const lineStart = (source: string, index: number) =>
  source.lastIndexOf('\n', index - 1) + 1

const indentOf = (source: string, index: number) =>
  /^[ \t]*/.exec(source.slice(lineStart(source, index)))![0]

/** First code or literal character of a segment (after comments and whitespace), or -1. */
const firstCode = (
  source: string,
  code: boolean[],
  start: number,
  end: number
) => {
  const comment = (code as any).comment as boolean[]
  for (let i = start; i < end; i++) {
    if (comment[i] || /\s/.test(source[i])) continue
    return i
  }
  return -1
}

const lastCode = (
  source: string,
  code: boolean[],
  start: number,
  end: number
) => {
  const comment = (code as any).comment as boolean[]
  for (let i = end - 1; i >= start; i--) {
    if (comment[i] || /\s/.test(source[i])) continue
    return i
  }
  return -1
}

/* ------------------------------------------------------------------ locating */

interface Located {
  code: boolean[]
  factoryOpen: number
  factoryClose: number
  arrayOpen: number
  arrayClose: number
  objectOpen: number
  objectClose: number
}

const locate = (source: string): Located | EditFailure => {
  const code = codeMask(source)
  const factories = findCalls(source, code, 'pikkuBetterAuth')
  if (factories.length === 0) {
    return fail(
      'no-factory',
      'No `pikkuBetterAuth(...)` call found in the file.'
    )
  }
  if (factories.length > 1) {
    return fail(
      'ambiguous',
      `Found ${factories.length} \`pikkuBetterAuth(...)\` calls; expected one.`
    )
  }
  const factoryOpen = factories[0]
  const factoryClose = matchClose(source, code, factoryOpen)
  if (factoryClose === -1) {
    return fail('no-factory', 'The `pikkuBetterAuth(` call is never closed.')
  }
  const calls = findCalls(source, code, 'betterAuth', factoryOpen, factoryClose)
  if (calls.length === 0) {
    return fail(
      'no-better-auth-call',
      'No `betterAuth({ ... })` call inside the `pikkuBetterAuth` factory.'
    )
  }
  if (calls.length > 1) {
    return fail(
      'ambiguous',
      `Found ${calls.length} \`betterAuth(...)\` calls inside the factory; expected one.`
    )
  }
  const callOpen = calls[0]
  const callClose = matchClose(source, code, callOpen)
  const objectOpen = skipSpace(source, code, callOpen + 1)
  if (source[objectOpen] !== '{' || callClose === -1) {
    return fail(
      'no-better-auth-call',
      '`betterAuth(...)` is not given an object literal, so its plugins cannot be found.'
    )
  }
  const objectClose = matchClose(source, code, objectOpen)
  const prop = findProperty(source, code, objectOpen, objectClose, 'plugins')
  if (!prop) {
    return fail(
      'no-plugins-array',
      'The `betterAuth({ ... })` options have no `plugins` property.'
    )
  }
  const arrayOpen = skipSpace(source, code, prop.valueStart)
  if (source[arrayOpen] !== '[') {
    return fail(
      'no-plugins-array',
      '`plugins` is not an array literal (it is built elsewhere), so entries cannot be edited in place.'
    )
  }
  return {
    code,
    factoryOpen,
    factoryClose,
    arrayOpen,
    arrayClose: matchClose(source, code, arrayOpen),
    objectOpen,
    objectClose,
  }
}

interface Property {
  keyStart: number
  valueStart: number
  valueEnd: number
  /** Index just past the property, including a trailing comma. */
  end: number
}

/** A depth-1 `name: value` property of the object `{open ... close}`. */
const findProperty = (
  source: string,
  code: boolean[],
  open: number,
  close: number,
  name: string
): Property | undefined => {
  const segments = splitTopLevel(source, code, open + 1, close)
  for (const segment of segments) {
    const keyStart = firstCode(source, code, segment.start, segment.end)
    if (keyStart === -1) continue
    const match = /^(?:([A-Za-z_$][\w$]*)|(["'])([^"']*)\2)\s*:/.exec(
      source.slice(keyStart, segment.end)
    )
    const key = match?.[1] ?? match?.[3]
    if (!match || key !== name) continue
    const valueStart = keyStart + match[0].length
    const last = lastCode(source, code, valueStart, segment.end)
    return {
      keyStart,
      valueStart,
      valueEnd: last + 1,
      end: segment.comma === -1 ? segment.end : segment.comma + 1,
    }
  }
  return undefined
}

interface Entry {
  factory: string
  /** The element's own text, from its first code character to its last. */
  start: number
  end: number
  segmentStart: number
  segmentEnd: number
  comma: number
}

const entriesOf = (source: string, located: Located): Entry[] | EditFailure => {
  const { code, arrayOpen, arrayClose } = located
  const entries: Entry[] = []
  for (const segment of splitTopLevel(
    source,
    code,
    arrayOpen + 1,
    arrayClose
  )) {
    const start = firstCode(source, code, segment.start, segment.end)
    if (start === -1) continue
    const end = lastCode(source, code, start, segment.end) + 1
    const text = source.slice(start, end)
    if (text.startsWith('...')) {
      return fail(
        'spread-entry',
        `The plugins array has a spread entry (\`${text.slice(0, 40)}\`); it cannot be edited safely.`
      )
    }
    const callee = /^([A-Za-z_$][\w$.]*)\s*\(/.exec(text)
    if (!callee) {
      return fail(
        'spread-entry',
        `A plugins entry is not a plain call (\`${text.slice(0, 40)}\`); it cannot be edited safely.`
      )
    }
    entries.push({
      factory: callee[1],
      start,
      end,
      segmentStart: segment.start,
      segmentEnd: segment.end,
      comma: segment.comma,
    })
  }
  return entries
}

/* ------------------------------------------------------------------- listing */

export type AuthPluginsIn =
  | {
      ok: true
      plugins: Array<{ factory: string; start: number; end: number }>
    }
  | EditFailure

/** The plugins in the `plugins: [...]` array, by the callee's name, with their source range. */
export const authPluginsIn = (source: string): AuthPluginsIn => {
  const located = locate(source)
  if ('ok' in located) return located
  const entries = entriesOf(source, located)
  if ('ok' in entries) return entries
  return {
    ok: true,
    plugins: entries.map(({ factory, start, end }) => ({
      factory,
      start,
      end,
    })),
  }
}

/* ------------------------------------------------------------------- editing */

type Edit = { start: number; end: number; text: string }

const applyEdits = (source: string, edits: Edit[]) => {
  let out = source
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  }
  return out
}

interface ImportDecl {
  start: number
  end: number
  from: string
  typeOnly: boolean
  named?: {
    start: number
    end: number
    names: string[]
    /** Each name's own source text, with any comment that sits with it. */
    texts: Record<string, NamedText>
    multiline: boolean
  }
}

const importDecls = (source: string, code: boolean[]): ImportDecl[] => {
  const decls: ImportDecl[] = []
  // The source with comments blanked out (same length, newlines kept), so an
  // apostrophe or `;` inside a comment in an import cannot hide it.
  const { comment } = codeMask(source)
  // split(''), not Array.from: indices must stay UTF-16 code units, which an
  // emoji in a comment would otherwise shift.
  const plain = source
    .split('')
    .map((ch, i) => (comment[i] && ch !== '\n' ? ' ' : ch))
    .join('')
  const re = /(^|\n)[ \t]*import\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(source))) {
    const start = m.index + m[1].length
    const kw = source.indexOf('import', start)
    if (!code[kw]) continue
    // Find the module specifier: a string literal directly after `import` (a
    // bare side-effect import), else the first one after `from`. The bare form
    // is tried first and the clause holds no quote or `;`, so one declaration
    // never runs on into the next statement.
    const rest = plain.slice(kw + 6)
    const spec =
      /^\s*(["'])([^"']+)\1|^\s*(?:type\s+)?([^"';]*?)\s*\bfrom\s*(["'])([^"']+)\4/.exec(
        rest
      )
    if (!spec) continue
    const specEnd = kw + 6 + spec[0].length
    let end = specEnd
    if (source[end] === ';') end++
    const clause = spec[3] ?? ''
    const typeOnly =
      /^\s*type\b/.test(rest) && /^\s*type\s+[{*A-Za-z]/.test(rest)
    const decl: ImportDecl = { start, end, from: spec[2] ?? spec[5], typeOnly }
    const brace = clause.indexOf('{')
    if (brace !== -1 && !clause.includes('*')) {
      const clauseStart = kw + 6 + rest.indexOf(clause)
      const open = clauseStart + brace
      const close = plain.indexOf('}', open)
      const inner = plain.slice(open + 1, close)
      const names: string[] = []
      const texts: Record<string, NamedText> = {}
      // Split where the comment-free text has its commas, so each name keeps
      // its original text (and the comments around it) for rendering. A
      // comment on the same line after a comma belongs to the name before it.
      let from = open + 1
      let previous: NamedText | undefined
      for (const piece of inner.split(',')) {
        let raw = source.slice(from, from + piece.length)
        let flat = piece
        const trailing = /^[ \t]*(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(raw)
        if (trailing && previous && !flat.slice(0, trailing[0].length).trim()) {
          previous.tail = [previous.tail, trailing[1]].filter(Boolean).join(' ')
          raw = raw.slice(trailing[0].length)
          flat = flat.slice(trailing[0].length)
        }
        const name = flat.trim()
        if (name) {
          const codeEnd = flat.trimEnd().length
          previous = texts[name] = {
            head: raw.slice(0, codeEnd).trim(),
            tail: raw.slice(codeEnd).trim(),
          }
          names.push(name)
        }
        from += piece.length + 1
      }
      decl.named = {
        start: open,
        end: close + 1,
        names,
        texts,
        multiline: inner.includes('\n'),
      }
    }
    decls.push(decl)
    re.lastIndex = end
  }
  return decls
}

/**
 * The range that removes one import statement: its own text, plus the whole
 * line when nothing else is on it, so a neighbour on the same line survives.
 */
const statementRange = (source: string, decl: ImportDecl) => {
  const lineBegin = lineStart(source, decl.start)
  const eolAt = source.indexOf('\n', decl.end)
  const lineEnd = eolAt === -1 ? source.length : eolAt
  const alone =
    source.slice(lineBegin, decl.start).trim() === '' &&
    source.slice(decl.end, lineEnd).trim() === ''
  if (alone) {
    return { start: lineBegin, end: eolAt === -1 ? source.length : eolAt + 1 }
  }
  // Something else shares the line: take the statement and the space after it.
  let end = decl.end
  while (source[end] === ' ' || source[end] === '\t') end++
  return { start: decl.start, end }
}

/** A named import's own text: the name with any comment before it, and the comments after it. */
type NamedText = { head: string; tail: string }

const hasLineComment = (text: string) => {
  const { comment } = codeMask(text)
  return text
    .split('')
    .some((_, i) => comment[i] && !comment[i - 1] && text.startsWith('//', i))
}

const renderNamed = (
  names: string[],
  multiline: boolean,
  texts: Record<string, NamedText> = {}
) => {
  // A name keeps its original text, comments included, with the comma after
  // the name and before a trailing comment. On a one-line import a line
  // comment would swallow the rest, so such a name is written bare.
  const own = (n: string) => texts[n]
  if (multiline) {
    const line = (n: string) => {
      const t = own(n)
      return t ? `  ${t.head},${t.tail ? ` ${t.tail}` : ''}` : `  ${n},`
    }
    return `{\n${names.map(line).join('\n')}\n}`
  }
  const inline = (n: string) => {
    const t = own(n)
    if (!t || hasLineComment(t.head + '\n' + t.tail)) return n
    return t.tail ? `${t.head} ${t.tail}` : t.head
  }
  return `{ ${names.map(inline).join(', ')} }`
}

const localName = (specifier: string) =>
  (
    specifier.replace(/^type\s+/, '').split(/\s+as\s+/)[1] ??
    specifier.replace(/^type\s+/, '')
  ).trim()

/** Count of code occurrences of `name` outside import declarations. */
const usesOf = (
  source: string,
  code: boolean[],
  name: string,
  decls: ImportDecl[]
): number => {
  let count = 0
  let at = source.indexOf(name)
  while (at !== -1) {
    const before = source[at - 1] ?? ' '
    const after = source[at + name.length] ?? ' '
    if (
      code[at] &&
      !IDENT_PART.test(before) &&
      !IDENT_PART.test(after) &&
      before !== '.' &&
      !decls.some((d) => at >= d.start && at < d.end)
    ) {
      count++
    }
    at = source.indexOf(name, at + 1)
  }
  return count
}

/** Edits that make sure `recipe.imports` are present. */
const addImportEdits = (
  source: string,
  code: boolean[],
  imports: EditableRecipe['imports']
): Edit[] => {
  const edits: Edit[] = []
  const decls = importDecls(source, code)
  const fresh: string[] = []
  for (const wanted of imports) {
    // A name already imported as a type only would be declared twice: move it out of the type import.
    const typeDecl = decls.find(
      (d) => d.from === wanted.from && d.typeOnly && d.named
    )
    if (typeDecl?.named) {
      const clash = (n: string) =>
        wanted.names.some((w) => localName(w) === localName(n))
      const keep = typeDecl.named.names.filter((n) => !clash(n))
      if (keep.length !== typeDecl.named.names.length) {
        if (keep.length === 0) {
          edits.push({ ...statementRange(source, typeDecl), text: '' })
        } else {
          edits.push({
            start: typeDecl.named.start,
            end: typeDecl.named.end,
            text: renderNamed(
              keep,
              typeDecl.named.multiline,
              typeDecl.named.texts
            ),
          })
        }
      }
    }
    const existing = decls.find(
      (d) => d.from === wanted.from && !d.typeOnly && d.named
    )
    if (existing?.named) {
      const wantedLocal = new Set(wanted.names.map(localName))
      // An inline `type X` specifier of a name we need as a value becomes plain `X`.
      const current = existing.named.names.map((n) =>
        /^type\s+/.test(n) && wantedLocal.has(localName(n))
          ? n.replace(/^type\s+/, '')
          : n
      )
      const have = new Set(current.map(localName))
      const missing = wanted.names.filter((n) => !have.has(localName(n)))
      if (
        missing.length === 0 &&
        current.every((n, i) => n === existing.named!.names[i])
      )
        continue
      const names = [...current, ...missing]
      edits.push({
        start: existing.named.start,
        end: existing.named.end,
        text: renderNamed(
          names,
          existing.named.multiline,
          existing.named.texts
        ),
      })
    } else {
      fresh.push(`import { ${wanted.names.join(', ')} } from '${wanted.from}'`)
    }
  }
  if (fresh.length) {
    const last = decls[decls.length - 1]
    if (last) {
      let at = last.end
      const nl = source.indexOf('\n', at)
      at = nl === -1 ? source.length : nl
      edits.push({ start: at, end: at, text: '\n' + fresh.join('\n') })
    } else {
      edits.push({ start: 0, end: 0, text: fresh.join('\n') + '\n' })
    }
  }
  return edits
}

/** Edits that add missing names to the factory's destructured services parameter. */
const addServiceEdits = (
  source: string,
  located: Located,
  services: string[]
): Edit[] | EditFailure => {
  if (services.length === 0) return []
  const { code, factoryOpen, factoryClose } = located
  // The first `({` (optionally after `async`) inside the factory's arguments.
  let paren = -1
  for (let i = factoryOpen + 1; i < factoryClose; i++) {
    if (code[i] && source[i] === '(') {
      const after = skipSpace(source, code, i + 1)
      if (source[after] === '{') {
        paren = after
      }
      break
    }
  }
  if (paren === -1) {
    return fail(
      'no-services-param',
      'The factory does not destructure its services (`async ({ ... }) => ...`), so the services a plugin needs cannot be added.'
    )
  }
  const close = matchClose(source, code, paren)
  const inner = splitTopLevel(source, code, paren + 1, close)
  const have = new Set(
    inner
      .map(
        (s) =>
          /^[A-Za-z_$][\w$]*/.exec(
            source.slice(firstCode(source, code, s.start, s.end) >>> 0, s.end)
          )?.[0]
      )
      .filter(Boolean) as string[]
  )
  const missing = services.filter((s) => !have.has(s))
  if (missing.length === 0) return []
  const lastEnd = lastCode(source, code, paren + 1, close) + 1
  if (lastEnd <= 0)
    return [
      { start: paren + 1, end: paren + 1, text: ` ${missing.join(', ')} ` },
    ]
  const trailing = source.slice(lastEnd, close).trim().startsWith(',')
  return [
    {
      start: lastEnd,
      end: lastEnd,
      text: `${trailing ? '' : ','} ${missing.join(', ')}`.replace(/^,$/, ','),
    },
  ]
}

export type SetAuthPluginResult =
  { ok: true; source: string; changed: boolean } | EditFailure

/** Takes out the imported names in `imports` that nothing in the file uses any more. */
const pruneImports = (
  after: string,
  imports: EditableRecipe['imports']
): string => {
  const afterCode = codeMask(after)
  const decls = importDecls(after, afterCode)
  const importEdits: Edit[] = []
  for (const wanted of imports) {
    const decl = decls.find(
      (d) => d.from === wanted.from && !d.typeOnly && d.named
    )
    if (!decl?.named) continue
    const keep = decl.named.names.filter((specifier) => {
      const name = localName(specifier)
      const mine = wanted.names.some((n) => localName(n) === name)
      return !mine || usesOf(after, afterCode, name, decls) > 0
    })
    if (keep.length === decl.named.names.length) continue
    if (keep.length === 0) {
      importEdits.push({ ...statementRange(after, decl), text: '' })
    } else {
      importEdits.push({
        start: decl.named.start,
        end: decl.named.end,
        text: renderNamed(keep, decl.named.multiline, decl.named.texts),
      })
    }
  }
  return applyEdits(after, importEdits)
}

/**
 * Turns a plugin on or off in the `pikkuBetterAuth` file.
 *
 * On: appends the recipe's call to the `plugins` array (matching its
 * indentation), merges its imports and adds the services it needs to the
 * factory's parameter. Already there: nothing changes. Off: removes the entry
 * with its leading comment lines, and the import names nothing else uses.
 * Database tables are not touched.
 */
export const setAuthPlugin = (
  source: string,
  recipe: EditableRecipe,
  on: boolean
): SetAuthPluginResult => {
  const located = locate(source)
  if ('ok' in located) return located
  const entries = entriesOf(source, located)
  if ('ok' in entries) return entries
  const present = entries.find((e) => e.factory === recipe.factory)

  if (on) {
    if (present) return { ok: true, source, changed: false }
    const { code, arrayClose } = located
    const edits: Edit[] = []
    const last = entries[entries.length - 1]
    const indent = last
      ? indentOf(source, last.start)
      : indentOf(source, located.arrayOpen) + '  '
    const call = recipe.call
      .split('\n')
      .map((line, i) => (i === 0 ? line : line ? indent + line : line))
      .join('\n')
    if (last) {
      const hasComma = last.comma !== -1
      let at = hasComma ? last.comma + 1 : last.end
      // Stay on the same line as a trailing comment.
      const eol = source.indexOf('\n', at)
      const rest = source.slice(at, eol === -1 ? source.length : eol)
      if (/^\s*(\/\/.*)?$/.test(rest) && eol !== -1 && eol < arrayClose)
        at = eol
      if (!hasComma && at !== last.end) {
        // The comma belongs right after the entry, not after its trailing comment.
        edits.push({ start: last.end, end: last.end, text: ',' })
        edits.push({ start: at, end: at, text: `\n${indent}${call},` })
      } else {
        edits.push({
          start: at,
          end: at,
          text: `${hasComma ? '' : ','}\n${indent}${call},`,
        })
      }
    } else {
      edits.push({
        start: located.arrayOpen + 1,
        end: arrayClose,
        text: `\n${indent}${call},\n${indentOf(source, located.arrayOpen)}`,
      })
    }
    const services = addServiceEdits(source, located, recipe.services)
    if ('ok' in services) return services
    edits.push(...services, ...addImportEdits(source, code, recipe.imports))
    return { ok: true, source: applyEdits(source, edits), changed: true }
  }

  if (!present) return { ok: true, source, changed: false }
  // More than one entry of the same plugin: take them out one at a time (each pass re-reads the file).
  const rest = entries.filter((e) => e.factory === recipe.factory).length - 1
  // Remove the entry with its leading comments (and the line it sits on).
  let start = present.segmentStart
  // A comment on the previous element's line belongs to that element.
  const firstBreak = source.indexOf('\n', start)
  if (
    firstBreak !== -1 &&
    firstBreak < present.start &&
    /^\s*(\/\/.*)?$/.test(source.slice(start, firstBreak))
  ) {
    start = firstBreak + 1
  } else {
    start = lineStart(source, present.start)
    if (start < present.segmentStart) start = present.segmentStart
  }
  let end = present.comma === -1 ? present.end : present.comma + 1
  const eol = source.indexOf('\n', end)
  // A comment on the entry's own line goes with it.
  if (eol !== -1 && /^\s*(\/\/.*)?$/.test(source.slice(end, eol))) end = eol + 1
  const edits: Edit[] = [{ start, end, text: '' }]
  // Last element without a trailing comma: drop the previous comma's dangling state is harmless; keep it.
  const after = applyEdits(source, edits)
  const result = pruneImports(after, recipe.imports)
  return rest > 0
    ? setAuthPlugin(result, recipe, false)
    : { ok: true, source: result, changed: true }
}

const nest = (segments: string[], value: string): string =>
  segments.length === 1
    ? `{ ${segments[0]}: ${value} }`
    : `{ ${segments[0]}: ${nest(segments.slice(1), value)} }`

const insertProperty = (
  source: string,
  code: boolean[],
  open: number,
  close: number,
  property: string
): string => {
  const segs = splitTopLevel(source, code, open + 1, close).filter(
    (s) => firstCode(source, code, s.start, s.end) !== -1
  )
  const inner = source.slice(open + 1, close)
  if (segs.length === 0) {
    return source.slice(0, open + 1) + ` ${property} ` + source.slice(close)
  }
  const last = segs[segs.length - 1]
  const lastEnd = lastCode(source, code, last.start, last.end) + 1
  const hasComma = last.comma !== -1
  if (inner.includes('\n')) {
    const indent = indentOf(
      source,
      firstCode(source, code, last.start, last.end)
    )
    const at = hasComma ? last.comma + 1 : lastEnd
    return (
      source.slice(0, at) +
      `${hasComma ? '' : ','}\n${indent}${property},` +
      source.slice(at)
    )
  }
  return source.slice(0, lastEnd) + `, ${property}` + source.slice(lastEnd)
}

/* ------------------------------------------------------------ option editing */

export type OptionTarget = { plugin?: string }

type ObjectSpot =
  | { kind: 'object'; code: boolean[]; open: number; close: number }
  | { kind: 'empty-call'; code: boolean[]; callOpen: number; callClose: number }
  | EditFailure

const spotFor = (source: string, target: OptionTarget): ObjectSpot => {
  const located = locate(source)
  if ('ok' in located) return located
  if (!target.plugin) {
    return {
      kind: 'object',
      code: located.code,
      open: located.objectOpen,
      close: located.objectClose,
    }
  }
  const entries = entriesOf(source, located)
  if ('ok' in entries) return entries
  const entry = entries.find((e) => e.factory === target.plugin)
  if (!entry)
    return fail(
      'not-found',
      `No \`${target.plugin}(...)\` entry in the plugins array.`
    )
  const { code } = located
  const callOpen = source.indexOf('(', entry.start)
  const callClose = matchClose(source, code, callOpen)
  const arg = skipSpace(source, code, callOpen + 1)
  if (arg >= callClose) return { kind: 'empty-call', code, callOpen, callClose }
  if (source[arg] !== '{') {
    return fail(
      'options-not-object',
      `The options of \`${target.plugin}(...)\` are not an object literal.`
    )
  }
  return {
    kind: 'object',
    code,
    open: arg,
    close: matchClose(source, code, arg),
  }
}

const NOT_LITERAL = Symbol('not-literal')

const NUMBER = /^-?\d+(_\d+)*(\.\d+)?$/
/** Whole numbers multiplied, as a length of time is often written: `60 * 1000`. */
const PRODUCT = /^\d+(_\d+)*(\s*\*\s*\d+(_\d+)*)+$/
const numberOf = (text: string): number => Number(text.replaceAll('_', ''))

/** Parses a plain literal (number, product of whole numbers, boolean, null, quoted string, array of those); anything else is not a literal. */
const parseLiteral = (text: string): unknown => {
  const t = text.trim()
  if (t === 'true') return true
  if (t === 'false') return false
  if (t === 'null') return null
  if (t === 'undefined') return undefined
  if (NUMBER.test(t)) return numberOf(t)
  if (PRODUCT.test(t))
    return t
      .split('*')
      .map(numberOf)
      .reduce((a, b) => a * b)
  const str =
    /^'((?:[^'\\\n]|\\.)*)'$/.exec(t) ?? /^"((?:[^"\\\n]|\\.)*)"$/.exec(t)
  if (str) {
    return str[1].replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, c: string) =>
      c.length === 5
        ? String.fromCharCode(parseInt(c.slice(1), 16))
        : c === 'n'
          ? '\n'
          : c === 'r'
            ? '\r'
            : c === 't'
              ? '\t'
              : c
    )
  }
  if (t.startsWith('[') && t.endsWith(']')) {
    const code = codeMask(t)
    const out: unknown[] = []
    for (const seg of splitTopLevel(t, code, 1, t.length - 1)) {
      const part = t.slice(seg.start, seg.end).trim()
      if (part === '') continue
      const value = parseLiteral(part)
      if (value === NOT_LITERAL) return NOT_LITERAL
      out.push(value)
    }
    return out
  }
  return NOT_LITERAL
}

const ESCAPES: Record<string, string> = {
  '\\': '\\\\',
  "'": "\\'",
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
}

/** Source text for a value: numbers, booleans, null, strings and arrays of those. */
const toLiteral = (value: unknown): string | undefined => {
  if (value === null) return 'null'
  if (typeof value === 'number')
    return Number.isFinite(value) ? String(value) : undefined
  if (typeof value === 'boolean') return String(value)
  if (typeof value === 'string')
    return `'${value.replace(/[\\'\n\r\t\u2028\u2029]/g, (c) => ESCAPES[c])}'`
  if (Array.isArray(value)) {
    const parts = value.map(toLiteral)
    return parts.every((p) => p !== undefined)
      ? `[${parts.join(', ')}]`
      : undefined
  }
  return undefined
}

export type OptionValue = { set: boolean; value?: unknown; source?: string }

export type ReadAuthOptionsResult =
  { ok: true; values: Record<string, OptionValue> } | EditFailure

const splitPath = (path: string) => path.split('.')

/**
 * Reads options by dotted path from `betterAuth({ ... })` (no `plugin`) or from
 * a plugin's options object. A literal value is returned parsed; any other
 * expression comes back as its source text with `set: true`.
 */
export const readAuthOptions = (
  source: string,
  target: OptionTarget,
  paths: string[]
): ReadAuthOptionsResult => {
  const spot = spotFor(source, target)
  if ('ok' in spot) return spot
  const values: Record<string, OptionValue> = {}
  for (const path of paths) {
    if (spot.kind === 'empty-call') {
      values[path] = { set: false }
      continue
    }
    const { code } = spot
    let open = spot.open
    let close = spot.close
    const segments = splitPath(path)
    let result: OptionValue = { set: false }
    for (let depth = 0; depth < segments.length; depth++) {
      const prop = findProperty(source, code, open, close, segments[depth])
      if (!prop) break
      const from = skipSpace(source, code, prop.valueStart)
      const text = source.slice(from, prop.valueEnd)
      if (depth === segments.length - 1) {
        const parsed = parseLiteral(text)
        const templated = optionFor(target, path)?.template
          ? templateMatcher(optionFor(target, path)!.template!).exec(
              text.trim()
            )
          : null
        result = templated
          ? { set: true, value: Number(templated[1]), source: text }
          : parsed === NOT_LITERAL
            ? { set: true, source: text }
            : { set: true, value: parsed }
        break
      }
      if (source[from] !== '{') break
      open = from
      close = matchClose(source, code, from)
    }
    values[path] = result
  }
  return { ok: true, values }
}

const removeProperty = (
  source: string,
  code: boolean[],
  open: number,
  close: number,
  prop: Property
): string => {
  const inner = source.slice(open + 1, close)
  const segs = splitTopLevel(source, code, open + 1, close)
  const index = segs.findIndex(
    (seg) => seg.start <= prop.keyStart && prop.keyStart < seg.end
  )
  const seg = segs[index]
  if (inner.includes('\n')) {
    // Whole lines: from the key's line (and any comment lines directly above) to the end of its comma's line.
    let start = lineStart(source, prop.keyStart)
    let above = start
    while (above > open) {
      const prev = lineStart(source, above - 1)
      if (
        /^\s*\/\/.*$/.test(source.slice(prev, above - 1)) &&
        prev >= seg.start - 1
      )
        above = prev
      else break
    }
    start = above
    let end = seg.comma === -1 ? prop.valueEnd : seg.comma + 1
    const eol = source.indexOf('\n', end)
    if (eol !== -1 && source.slice(end, eol).trim() === '') end = eol + 1
    return source.slice(0, start) + source.slice(end)
  }
  const keyStart = firstCode(source, code, seg.start, seg.end)
  if (seg.comma !== -1) {
    const next = skipSpace(source, code, seg.comma + 1)
    return source.slice(0, keyStart) + source.slice(next)
  }
  // The last property: take the comma before it too.
  const prev = index > 0 ? segs[index - 1].comma : -1
  const from = prev === -1 ? keyStart : prev
  const to = lastCode(source, code, seg.start, seg.end) + 1
  return source.slice(0, from) + source.slice(to)
}

const objectIsEmpty = (
  source: string,
  code: boolean[],
  open: number,
  close: number
) => firstCode(source, code, open + 1, close) === -1

export type SetAuthOptionsResult =
  { ok: true; source: string; changed: boolean } | EditFailure

/**
 * Sets or removes options by dotted path, creating nested objects as needed.
 * `undefined` removes the option (back to better-auth's default) and tidies
 * objects it leaves empty. Idempotent. Refuses, with `not-literal`, to replace
 * or remove an existing value that is code rather than a literal, and with
 * `options-not-object` when a parent on the path is not an object literal.
 */
export const setAuthOptions = (
  source: string,
  target: OptionTarget,
  changes: Record<string, unknown>
): SetAuthOptionsResult => {
  let current = source
  for (const [path, value] of Object.entries(changes)) {
    const segments = splitPath(path)
    const bad = segments.find((segment) => !/^[A-Za-z_$][\w$]*$/.test(segment))
    if (bad !== undefined) {
      return fail(
        'unknown-option',
        `\`${path}\` is not an option path (\`${bad}\` is not a name).`
      )
    }
    const option = optionFor(target, path)
    if (!option) {
      return fail(
        'unknown-option',
        target.plugin
          ? `\`${path}\` is not a setting of \`${target.plugin}\` that can be changed here.`
          : `\`${path}\` is not a better-auth setting that can be changed here.`
      )
    }
    const invalid =
      value === undefined ? undefined : invalidValue(option, value)
    if (invalid) {
      return fail('invalid-value', `\`${path}\` ${invalid}.`)
    }
    const step = setOne(current, target, segments, value, option)
    if (!step.ok) return step
    current = step.source
    // A template that no longer appears lets go of its import.
    if (step.changed && value === undefined && option.imports?.length) {
      current = pruneImports(current, option.imports)
    }
    // A template that calls something needs it imported.
    if (step.changed && value !== undefined && option.imports?.length) {
      current = applyEdits(
        current,
        addImportEdits(current, codeMask(current), option.imports)
      )
    }
  }
  return { ok: true, source: current, changed: current !== source }
}

/** Why a value does not suit a setting, or undefined when it does. */
const invalidValue = (
  option: AuthOption,
  value: unknown
): string | undefined => {
  switch (option.kind) {
    case 'number':
    case 'seconds':
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        return 'must be a whole number'
      }
      if (option.min !== undefined && value < option.min) {
        return `must be at least ${option.min}`
      }
      if (option.max !== undefined && value > option.max) {
        return `must be at most ${option.max}`
      }
      return undefined
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'must be true or false'
    case 'string':
      return typeof value === 'string' ? undefined : 'must be text'
    case 'strings':
      return Array.isArray(value) && value.every((v) => typeof v === 'string')
        ? undefined
        : 'must be a list of text'
    case 'choice':
      return typeof value === 'string' && option.choices?.includes(value)
        ? undefined
        : `must be one of ${(option.choices ?? []).join(', ')}`
  }
}

/** The known setting for a path: a plugin's (by its factory name) or one of better-auth's own. */
const optionFor = (
  target: OptionTarget,
  path: string
): AuthOption | undefined => {
  if (target.plugin) {
    const recipe = Object.values(AUTH_PLUGIN_RECIPES).find(
      (r) => r.factory === target.plugin
    )
    return recipe?.options.find((o) => o.path === path)
  }
  return CORE_AUTH_SECTIONS.flatMap((section) => section.options).find(
    (o) => o.path === path
  )
}

/** A regex matching what a `template` option looks like once written, capturing the number. */
const templateMatcher = (template: string): RegExp =>
  new RegExp(
    '^' +
      template
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace('\\$value', '(-?\\d+(?:\\.\\d+)?)')
        .replace(/\s+/g, '\\s*') +
      '$'
  )

/**
 * Sets one option of a plugin, by a setting this package knows (see the
 * recipes' `options`). The value is a plain value, written as a literal, or put
 * into the option's `template` (`organizationMemberLimit({ default: $value })`)
 * when it has one. `undefined` removes it. Idempotent.
 */
export const setAuthPluginOption = (
  source: string,
  factory: string,
  path: string | string[],
  value: unknown
): SetAuthOptionsResult =>
  setAuthOptions(
    source,
    { plugin: factory },
    { [Array.isArray(path) ? path.join('.') : path]: value }
  )

const setOne = (
  source: string,
  target: OptionTarget,
  segments: string[],
  value: unknown,
  option?: AuthOption
): SetAuthOptionsResult => {
  const plain = value === undefined ? undefined : toLiteral(value)
  if (value !== undefined && plain === undefined) {
    return fail(
      'not-literal',
      `\`${segments.join('.')}\` was given a value that cannot be written as a literal.`
    )
  }
  const matcher = option?.template
    ? templateMatcher(option.template)
    : undefined
  const literal =
    plain !== undefined && option?.template
      ? option.template.replace('$value', () => plain)
      : plain
  const spot = spotFor(source, target)
  if ('ok' in spot) return spot
  if (spot.kind === 'empty-call') {
    if (literal === undefined) return { ok: true, source, changed: false }
    const text = nest(segments, literal)
    return {
      ok: true,
      source:
        source.slice(0, spot.callOpen + 1) +
        text +
        source.slice(spot.callClose),
      changed: true,
    }
  }
  const { code } = spot
  // Walk down to the deepest object that exists.
  const chain: Array<{ open: number; close: number; prop?: Property }> = [
    { open: spot.open, close: spot.close },
  ]
  let depth = 0
  for (; depth < segments.length; depth++) {
    const { open, close } = chain[chain.length - 1]
    const prop = findProperty(source, code, open, close, segments[depth])
    if (!prop) break
    const from = skipSpace(source, code, prop.valueStart)
    if (depth === segments.length - 1) {
      chain.push({ open: from, close: prop.valueEnd, prop })
      break
    }
    if (source[from] !== '{') {
      return fail(
        'options-not-object',
        `\`${segments.slice(0, depth + 1).join('.')}\` is not an object literal, so \`${segments.slice(depth + 1).join('.')}\` cannot be set inside it.`
      )
    }
    chain.push({ open: from, close: matchClose(source, code, from), prop })
  }
  const leafExists =
    depth === segments.length - 1 &&
    chain[chain.length - 1].prop !== undefined &&
    chain.length === segments.length + 1

  if (literal === undefined) {
    if (!leafExists) return { ok: true, source, changed: false }
    const leaf = chain[chain.length - 1]
    const text = source.slice(
      skipSpace(source, code, leaf.prop!.valueStart),
      leaf.prop!.valueEnd
    )
    if (parseLiteral(text) === NOT_LITERAL && !matcher?.test(text.trim())) {
      return fail(
        'not-literal',
        `\`${segments.join('.')}\` is set to code (\`${text.slice(0, 60)}\`), not a plain value, so it is left alone.`
      )
    }
    let out = removeProperty(
      source,
      code,
      chain[chain.length - 2].open,
      chain[chain.length - 2].close,
      leaf.prop!
    )
    // Tidy objects the removal left empty.
    for (let level = chain.length - 2; level >= 1; level--) {
      const outCode = codeMask(out)
      const parent = chain[level - 1]
      const self = chain[level]
      // Offsets above the edit are unchanged, so the object still starts where it did.
      const close = matchClose(out, outCode, self.open)
      if (!objectIsEmpty(out, outCode, self.open, close)) break
      const parentClose = matchClose(out, outCode, parent.open)
      const prop = findProperty(
        out,
        outCode,
        parent.open,
        parentClose,
        segments[level - 1]
      )
      if (!prop) break
      out = removeProperty(out, outCode, parent.open, parentClose, prop)
    }
    return { ok: true, source: out, changed: out !== source }
  }

  if (leafExists) {
    const leaf = chain[chain.length - 1].prop!
    const from = skipSpace(source, code, leaf.valueStart)
    const text = source.slice(from, leaf.valueEnd)
    const parsed = parseLiteral(text)
    if (parsed === NOT_LITERAL && !matcher?.test(text.trim())) {
      return fail(
        'not-literal',
        `\`${segments.join('.')}\` is set to code (\`${text.slice(0, 60)}\`), not a plain value, so it is left alone.`
      )
    }
    if (
      text.trim() === literal ||
      (parsed !== NOT_LITERAL && toLiteral(parsed) === literal)
    )
      return { ok: true, source, changed: false }
    return {
      ok: true,
      source: source.slice(0, from) + literal + source.slice(leaf.valueEnd),
      changed: true,
    }
  }
  // Insert the missing tail into the deepest existing object.
  const parent = chain[chain.length - 1]
  const missing = segments.slice(chain.length - 1)
  const text =
    missing.length === 1
      ? `${missing[0]}: ${literal}`
      : `${missing[0]}: ${nest(missing.slice(1), literal)}`
  return {
    ok: true,
    source: insertProperty(source, code, parent.open, parent.close, text),
    changed: true,
  }
}
