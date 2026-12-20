import { readFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { ErrorCode } from '@pikku/inspector'
import { collectAppSources } from './app-sources.js'
import { lintConfigFor, type PikkuConfigFile } from './core-import-checks.js'
import { readJsonSafe } from './shared-checks.js'
import type {
  ValidateFinding,
  ValidateSeverity,
} from './virtual-user-checks.js'

/** A comment on the call's line, or the line above, that keeps one awaited in-request delay. */
export const ALLOW_MARKER = 'pikku-allow-timer'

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

/**
 * Where a Node-only entrypoint lives. A Worker never loads these, and they are
 * the files the `process.env` and `fs` policy rules already exempt.
 */
const NODE_ONLY_FILE = /(^|\/)(start|server)\.[cm]?ts$/
const NODE_ONLY_DIRECTORY = new Set(['bin', 'scripts', 'artifacts'])
const TEST_DIRECTORY = new Set(['test', 'tests', '__tests__', 'e2e'])
const TEST_FILE = /\.(test|spec|e2e)\.[cm]?tsx?$/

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
export const tokenize = (source: string): Token[] => {
  const tokens: Token[] = []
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
      while (i < source.length && source[i] !== '\n') i++
    } else if (c === '/' && next === '*') {
      i += 2
      while (
        i < source.length &&
        !(source[i] === '*' && source[i + 1] === '/')
      ) {
        if (source[i] === '\n') line++
        i++
      }
      i += 2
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
  return tokens
}

export type TimerUse = { line: number; what: string }

/** Every `setTimeout` / `setInterval` call and `node:timers` import in `source`. */
export const findTimerUses = (source: string): TimerUse[] => {
  if (!/setTimeout|setInterval|timers/.test(source)) return []
  const tokens = tokenize(source)
  const lines = source.split('\n')
  const allowed = (line: number) =>
    lines[line - 1]?.includes(ALLOW_MARKER) ||
    lines[line - 2]?.includes(ALLOW_MARKER)
  const uses: TimerUse[] = []
  for (const [index, token] of tokens.entries()) {
    const prev = tokens[index - 1]
    const before = tokens[index - 2]
    const after = tokens[index + 1]

    if (token.kind === 'string' && TIMER_MODULES.has(token.text)) {
      const fromImport = prev?.kind === 'word' && prev.text === 'from'
      const sideEffect = prev?.kind === 'word' && prev.text === 'import'
      const call =
        prev?.kind === 'punct' &&
        prev.text === '(' &&
        before?.kind === 'word' &&
        (before.text === 'import' || before.text === 'require')
      if ((fromImport || sideEffect || call) && !allowed(token.line))
        uses.push({ line: token.line, what: `import of '${token.text}'` })
      continue
    }

    if (token.kind !== 'word' || !TIMER_NAMES.has(token.text)) continue
    if (prev?.kind === 'word' && DECLARING_KEYWORDS.has(prev.text)) continue
    if (allowed(token.line)) continue
    const called =
      after?.kind === 'punct' &&
      (after.text === '(' || after.text === '<' || after.text === '?.')
    if (!called) continue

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

type Severity = ValidateSeverity | 'off'

const severityFor = (config: PikkuConfigFile | null): Severity => {
  const configured = (config?.lint as { timers?: unknown } | undefined)?.timers
  return configured === 'off' ||
    configured === 'error' ||
    configured === 'warn' ||
    configured === 'info'
    ? configured
    : 'error'
}

const isOutOfScope = (
  dir: string,
  file: string,
  frontendDirs: string[]
): boolean => {
  if (file.endsWith('.tsx') || TEST_FILE.test(file)) return true
  const rel = relative(dir, file).split(sep)
  if (NODE_ONLY_FILE.test(rel.join('/'))) return true
  const directories = rel.slice(0, -1)
  if (
    directories.some((d) => TEST_DIRECTORY.has(d) || NODE_ONLY_DIRECTORY.has(d))
  )
    return true
  return frontendDirs.some((f) => file === f || file.startsWith(f + sep))
}

const frontendDirectories = (
  rootDir: string,
  config: PikkuConfigFile | null
): string[] => {
  const frontends = config?.frontends
  if (!frontends || typeof frontends !== 'object') return []
  return Object.values(frontends as Record<string, unknown>).flatMap((f) =>
    typeof (f as { cwd?: unknown })?.cwd === 'string'
      ? [resolve(rootDir, (f as { cwd: string }).cwd)]
      : []
  )
}

/**
 * `setTimeout` and `setInterval` do not belong in code a Worker runs.
 *
 * A Cloudflare Worker, like any serverless target, stops after the event that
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
  const frontendDirs = frontendDirectories(
    lintConfig.file.slice(0, -'pikku.config.json'.length),
    lintConfig.config
  )

  const findings: ValidateFinding[] = []
  for (const file of await collectAppSources(dir)) {
    if (isOutOfScope(dir, file, frontendDirs)) continue
    for (const use of findTimerUses(await readFile(file, 'utf8'))) {
      findings.push({
        id: 'worker-timers',
        code: ErrorCode.WORKER_UNFRIENDLY_TIMER,
        severity,
        message: `${relative(dir, file)}:${use.line} uses ${use.what} — a Cloudflare Worker (and any serverless target) stops after the event that woke it, so a timer outlives the invocation and never fires, or keeps state alive across requests`,
        path: `${file}:${use.line}`,
        fixHint: `Use a queue (delayed job) or a workflow sleep for a delay, and a scheduled task for an interval. For a short delay inside one request, await a Promise-based helper only where the docs say that is acceptable. A delay awaited inside one request may carry a '// pikku-allow-timer: <reason>' comment. A Node-only app can set "lint": { "timers": "off" } in ${relative(dir, lintConfig.file)}. See https://pikku.dev/docs/pikku-cli/errors/pku731`,
      })
    }
  }
  return findings
}
