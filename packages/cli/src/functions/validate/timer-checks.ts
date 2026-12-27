import { readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { ErrorCode } from '@pikku/inspector'
import { isGenerated } from './app-sources.js'
import { findSourceFiles } from '../../utils/find-source-files.js'
import { projectSourceDirs } from '../../utils/project-packages.js'
import { lintConfigFor, type PikkuConfigFile } from './core-import-checks.js'
import { readJsonSafe } from './shared-checks.js'
import type {
  ValidateFinding,
  ValidateSeverity,
} from './virtual-user-checks.js'

/**
 * A comment on the call's line, or the line above, that keeps one awaited
 * in-request delay. It must say why: `pikku-allow-timer: <reason>`.
 */
export const ALLOW_MARKER = /pikku-allow-timer:\s*\S/

const TIMER_NAMES = new Set(['setTimeout', 'setInterval'])
const TIMER_MODULES = new Set([
  'timers',
  'node:timers',
  'timers/promises',
  'node:timers/promises',
])
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self', 'global'])
const DECLARING_KEYWORDS = new Set([
  'function',
  'class',
  'const',
  'let',
  'var',
  'interface',
  'type',
])

const FUNCTION_FACTORY = /^pikku\w*Func$/

const TEST_DIRECTORY = new Set(['test', 'tests', '__tests__'])
const TEST_FILE = /\.(test|spec|e2e)\.[cm]?tsx?$/

type Comment = { line: number; text: string }

type Token =
  | { kind: 'word'; text: string; line: number }
  | { kind: 'punct'; text: string; line: number }
  | { kind: 'string'; text: string; line: number }

const isWordStart = (c: string) => /[A-Za-z_$]/.test(c)
const isWordPart = (c: string) => /[A-Za-z0-9_$]/.test(c)

/** A `/` after one of these opens a regular expression rather than dividing. */
const REGEX_AFTER = new Set([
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
const REGEX_AFTER_WORD = new Set([
  'return',
  'typeof',
  'case',
  'in',
  'of',
  'delete',
  'void',
  'throw',
  'new',
])

/**
 * Cuts source into words, punctuation and string literals, dropping comments
 * and the text of template literals and regular expressions. What is left is
 * enough to tell a call from a mention in a comment, a string or a template.
 * A template's `${ }` holes are lexed as code.
 */
export const tokenize = (
  source: string
): { tokens: Token[]; comments: Comment[] } => {
  const tokens: Token[] = []
  const comments: Comment[] = []
  let i = 0
  let line = 1
  // Template literals nest through `${ }`; each entry is the brace depth that closes the hole.
  const holes: number[] = []
  let depth = 0

  const lastToken = () => tokens[tokens.length - 1]
  const readTemplate = () => {
    // i is just past the opening backtick or the closing brace of a hole
    while (i < source.length) {
      const c = source[i]!
      if (c === '\\') {
        if (source[i + 1] === '\n') line++
        i += 2
        continue
      }
      if (c === '\n') line++
      if (c === '`') {
        i++
        return
      }
      if (c === '$' && source[i + 1] === '{') {
        i += 2
        holes.push(depth)
        depth++
        return
      }
      i++
    }
  }

  while (i < source.length) {
    const c = source[i]!
    const next = source[i + 1]
    if (c === '\n') {
      line++
      i++
    } else if (/\s/.test(c)) {
      i++
    } else if (c === '/' && next === '/') {
      const start = i
      while (i < source.length && source[i] !== '\n') i++
      comments.push({ line, text: source.slice(start, i) })
    } else if (c === '/' && next === '*') {
      const start = i
      i += 2
      while (
        i < source.length &&
        !(source[i] === '*' && source[i + 1] === '/')
      ) {
        if (source[i] === '\n') line++
        i++
      }
      i += 2
      comments.push({ line, text: source.slice(start, i) })
    } else if (c === '"' || c === "'") {
      const start = line
      let text = ''
      i++
      while (i < source.length && source[i] !== c && source[i] !== '\n') {
        if (source[i] === '\\') {
          text += source[i + 1] ?? ''
          i += 2
        } else {
          text += source[i]
          i++
        }
      }
      i++
      tokens.push({ kind: 'string', text, line: start })
    } else if (c === '`') {
      i++
      const start = line
      readTemplate()
      tokens.push({ kind: 'string', text: '', line: start })
    } else if (
      c === '}' &&
      holes.length > 0 &&
      holes[holes.length - 1] === depth - 1
    ) {
      holes.pop()
      depth--
      const start = line
      i++
      readTemplate()
      tokens.push({ kind: 'string', text: '', line: start })
    } else if (c === '/') {
      const prev = lastToken()
      const opensRegex =
        !prev ||
        (prev.kind === 'punct' && REGEX_AFTER.has(prev.text)) ||
        (prev.kind === 'word' && REGEX_AFTER_WORD.has(prev.text))
      if (opensRegex) {
        i++
        let inClass = false
        while (i < source.length && source[i] !== '\n') {
          const r = source[i]!
          if (r === '\\') i++
          else if (r === '[') inClass = true
          else if (r === ']') inClass = false
          else if (r === '/' && !inClass) break
          i++
        }
        i++
        while (i < source.length && isWordPart(source[i]!)) i++
        tokens.push({ kind: 'string', text: '', line })
      } else {
        tokens.push({ kind: 'punct', text: '/', line })
        i++
      }
    } else if (isWordStart(c)) {
      const start = i
      while (i < source.length && isWordPart(source[i]!)) i++
      tokens.push({ kind: 'word', text: source.slice(start, i), line })
    } else {
      if (c === '{') depth++
      if (c === '}') depth--
      if (c === '?' && next === '.') {
        tokens.push({ kind: 'punct', text: '?.', line })
        i += 2
      } else {
        tokens.push({ kind: 'punct', text: c, line })
        i++
      }
    }
  }
  return { tokens, comments }
}

const MEMBER_MODIFIERS = new Set([
  'static',
  'private',
  'public',
  'protected',
  'abstract',
  'async',
  'get',
  'set',
  'readonly',
  'declare',
  'override',
])

const matchingParen = (tokens: Token[], open: number): number => {
  let depth = 0
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t.kind !== 'punct') continue
    if (t.text === '(') depth++
    else if (t.text === ')' && --depth === 0) return i
  }
  return -1
}

/**
 * `setTimeout(...)` written as a member of a class, object literal or
 * interface rather than called: a modifier before it, or a member position
 * (after `{`, `;`, `,` or `}`) with a body or a return type after the
 * parameter list.
 */
const isMethodDeclaration = (tokens: Token[], index: number): boolean => {
  const prev = tokens[index - 1]
  if (prev?.kind === 'word' && MEMBER_MODIFIERS.has(prev.text)) return true
  if (prev?.kind !== 'punct' || !['{', ';', ',', '}'].includes(prev.text))
    return false
  const open = tokens[index + 1]
  if (open?.text !== '(') return false
  const close = matchingParen(tokens, index + 1)
  const after = tokens[close + 1]
  return after?.kind === 'punct' && (after.text === '{' || after.text === ':')
}

/** `import type { … } from '…'`, which loads nothing at run time. */
const isTypeOnly = (tokens: Token[], from: number): boolean => {
  for (let i = from - 1; i >= 0 && from - i < 200; i--) {
    const t = tokens[i]!
    if (t.kind === 'word' && (t.text === 'import' || t.text === 'export'))
      return tokens[i + 1]?.text === 'type' && tokens[i + 2]?.text !== 'from'
    if (t.kind === 'punct' && t.text === ';') return false
  }
  return false
}

export type TimerUse = { line: number; what: string }

type TokenRange = { from: number; to: number }

/**
 * The line ranges of every object literal that declares `deploy: 'server'`,
 * which is a function's config: its body sits inside the same braces, so a
 * timer there runs only in a long-running server process.
 */
const serverFunctionRanges = (tokens: Token[]): TokenRange[] => {
  const ranges: TokenRange[] = []
  for (const [index, token] of tokens.entries()) {
    if (token.kind !== 'word' || token.text !== 'deploy') continue
    const prev = tokens[index - 1]
    if (prev?.kind !== 'punct' || (prev.text !== '{' && prev.text !== ','))
      continue
    if (tokens[index + 1]?.text !== ':') continue
    const value = tokens[index + 2]
    if (value?.kind !== 'string' || value.text !== 'server') continue

    let open = -1
    let depth = 0
    for (let i = index - 1; i >= 0; i--) {
      const t = tokens[i]!
      if (t.kind !== 'punct') continue
      if (t.text === '}') depth++
      else if (t.text === '{' && depth-- === 0) {
        open = i
        break
      }
    }
    if (open === -1) continue
    const callee = tokens[open - 2]
    if (
      tokens[open - 1]?.text !== '(' ||
      callee?.kind !== 'word' ||
      !FUNCTION_FACTORY.test(callee.text)
    )
      continue
    let close = -1
    depth = 0
    for (let i = open; i < tokens.length; i++) {
      const t = tokens[i]!
      if (t.kind !== 'punct') continue
      if (t.text === '{') depth++
      else if (t.text === '}' && --depth === 0) {
        close = i
        break
      }
    }
    ranges.push({ from: open, to: close === -1 ? tokens.length : close })
  }
  return ranges
}

/**
 * Every `setTimeout` / `setInterval` call and `node:timers` import in `source`,
 * except those inside a function config that declares `deploy: 'server'`. A
 * `node:timers` import is let through in a file that has such a function; the
 * calls it brings in are still judged where they are made.
 */
export const findTimerUses = (source: string): TimerUse[] => {
  if (!/setTimeout|setInterval|timers/.test(source)) return []
  const { tokens, comments } = tokenize(source)
  const allowedLines = new Set(
    comments.filter((c) => ALLOW_MARKER.test(c.text)).map((c) => c.line)
  )
  const allowed = (line: number) =>
    allowedLines.has(line) || allowedLines.has(line - 1)
  const serverRanges = serverFunctionRanges(tokens)
  const inServerFunction = (at: number) =>
    serverRanges.some((r) => at >= r.from && at <= r.to)
  const uses: TimerUse[] = []
  for (const [index, token] of tokens.entries()) {
    const prev = tokens[index - 1]
    const before = tokens[index - 2]
    const after = tokens[index + 1]

    if (token.kind === 'string' && TIMER_MODULES.has(token.text)) {
      const fromImport =
        prev?.kind === 'word' &&
        prev.text === 'from' &&
        !isTypeOnly(tokens, index)
      const sideEffect = prev?.kind === 'word' && prev.text === 'import'
      const call =
        prev?.kind === 'punct' &&
        prev.text === '(' &&
        before?.kind === 'word' &&
        (before.text === 'import' || before.text === 'require')
      if (
        (fromImport || sideEffect || call) &&
        !allowed(token.line) &&
        serverRanges.length === 0
      )
        uses.push({ line: token.line, what: `import of '${token.text}'` })
      continue
    }

    if (token.kind !== 'word' || !TIMER_NAMES.has(token.text)) continue
    if (prev?.kind === 'word' && DECLARING_KEYWORDS.has(prev.text)) continue
    if (allowed(token.line) || inServerFunction(index)) continue
    const called =
      after?.kind === 'punct' && (after.text === '(' || after.text === '?.')
    if (!called) continue
    if (isMethodDeclaration(tokens, index)) continue

    const qualified =
      prev?.kind === 'punct' && (prev.text === '.' || prev.text === '?.')
    if (!qualified) {
      uses.push({ line: token.line, what: `${token.text}()` })
      continue
    }
    const owner = before?.kind === 'word' ? before.text : undefined
    if (owner && GLOBAL_OBJECTS.has(owner))
      uses.push({ line: token.line, what: `${owner}.${token.text}()` })
  }
  return uses
}

type Severity = Extract<ValidateSeverity, 'warn' | 'error'> | 'off'

const severityFor = (config: PikkuConfigFile | null): Severity => {
  const configured = (config?.lint as { timers?: unknown } | undefined)?.timers
  return configured === 'off' || configured === 'error' || configured === 'warn'
    ? configured
    : 'error'
}

/** What the inspector reads when the config names no `ignoreFiles`. */
const DEFAULT_IGNORE = [
  '**/*.test.ts',
  '**/*.spec.ts',
  '**/node_modules/**',
  '**/dist/**',
]

const isTestSource = (dir: string, file: string): boolean => {
  if (TEST_FILE.test(file)) return true
  return relative(dir, file)
    .split(sep)
    .slice(0, -1)
    .some((d) => TEST_DIRECTORY.has(d))
}

/**
 * `setTimeout` and `setInterval` do not belong in code a serverless function runs.
 *
 * A serverless function stops after the event that
 * woke it: a timer outlives the invocation and never fires, or holds state in
 * an isolate the next request may not reach. The delay or the repetition has
 * to be something the platform owns — a queue, a scheduled task or a workflow
 * sleep.
 */
export const runTimerChecks = async (
  dir: string
): Promise<ValidateFinding[]> => {
  const own = await readJsonSafe<PikkuConfigFile>(
    join(dir, 'pikku.config.json')
  )
  const lintConfig = await lintConfigFor(dir, own)
  const severity = severityFor(lintConfig.config)
  if (severity === 'off') return []
  const ignoreFiles = Array.isArray(lintConfig.config?.ignoreFiles)
    ? (lintConfig.config.ignoreFiles as string[])
    : DEFAULT_IGNORE

  const findings: ValidateFinding[] = []
  // The files the inspector reads, so what is bundled is what is checked.
  const files = await findSourceFiles(
    dir,
    projectSourceDirs(dir),
    ignoreFiles,
    '**/*.{ts,mts,cts}'
  )
  for (const file of new Set(files)) {
    if (isGenerated(file) || isTestSource(dir, file)) continue
    for (const use of findTimerUses(await readFile(file, 'utf8'))) {
      findings.push({
        id: 'worker-timers',
        code: ErrorCode.WORKER_UNFRIENDLY_TIMER,
        severity,
        message: `${relative(dir, file)}:${use.line} uses ${use.what} — a serverless function stops after the event that woke it, so a timer outlives the invocation and never fires, or keeps state alive across requests`,
        path: `${file}:${use.line}`,
        fixHint: `If the function must run timers, set deploy: 'server' on it so it runs in a long-running server process. Otherwise use a queue (delayed job) or a workflow sleep for a delay, and a scheduled task for an interval. For a short delay inside one request, await a Promise-based helper only where the docs say that is acceptable. A delay awaited inside one request may carry a '// pikku-allow-timer: <reason>' comment (the reason is required). A Node-only app can set "lint": { "timers": "off" } in ${relative(dir, lintConfig.file)}. See https://pikku.dev/docs/pikku-cli/errors/pku731`,
      })
    }
  }
  return findings
}
