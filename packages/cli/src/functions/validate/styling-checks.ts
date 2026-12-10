import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { findFrontends } from '@pikku/code-edit/brand'
import type { ValidateFinding } from './virtual-user-checks.js'

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.pikku',
  '.output',
  '.tanstack',
  'paraglide',
])

const posix = (path: string) => path.split(sep).join('/')

const cssFilesIn = (dir: string): string[] => {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return cssFilesIn(path)
    return entry.name.endsWith('.css') ? [path] : []
  })
}

const sourceFilesIn = (dir: string): string[] => {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFilesIn(path)
    return /\.[jt]sx$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)
      ? [path]
      : []
  })
}

const STATIC_PROP =
  /(['"]?[\w-]+['"]?)\s*:\s*(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)\s*(?:,|$)/g

/** How many `style={{ ... }}` props hold a literal value that a Tailwind class (`mt-[24px]`) could carry. Custom properties and computed values are fine. */
export const staticInlineStyles = (source: string): number => {
  let count = 0
  for (const m of source.matchAll(/\bstyle=\{\{([^{}]*)\}\}/g)) {
    const body = m[1]
    if (body.includes('${') || body.includes('`')) continue
    const hit = [...body.matchAll(STATIC_PROP)].some(
      (p) => !p[1].replace(/['"]/g, '').startsWith('--')
    )
    if (hit) count++
  }
  return count
}

/** True for a stylesheet that is the Tailwind entry: it imports tailwindcss, so its theme and base layer are allowed. */
const importsTailwind = (css: string) =>
  /@import\s+(?:url\()?['"]tailwindcss(?:\/[^'"]*)?['"]/.test(css)

/** The class selectors and `@utility` names a stylesheet defines, without the ones inside `@theme`, `@font-face` and `@layer base`. */
export const customClassesOf = (css: string): string[] => {
  const text = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/url\([^)]*\)/g, '')
    .replace(/"[^"]*"|'[^']*'/g, '""')
  const found = new Set<string>()
  for (const m of text.matchAll(/@utility\s+([\w-]+)/g))
    found.add(`@utility ${m[1]}`)
  let rest = text
  // Blocks that only carry tokens, fonts or element resets.
  for (const at of [
    '@theme',
    '@font-face',
    '@layer\\s+base',
    '@property',
    '@custom-variant',
  ]) {
    rest = stripBlocks(rest, new RegExp(`${at}[^{;]*\\{`, 'g'))
  }
  for (const m of rest.matchAll(/([^{};]*)\{/g)) {
    const selector = m[1]
    if (
      /^\s*@(media|supports|container|layer|keyframes|import|variant|utility)\b/.test(
        selector
      )
    )
      continue
    for (const c of selector.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g))
      found.add(`.${c[1]}`)
  }
  return [...found]
}

/** Removes every block opened by `open`, braces balanced. */
const stripBlocks = (text: string, open: RegExp): string => {
  let out = ''
  let last = 0
  for (const m of text.matchAll(open)) {
    if (m.index < last) continue
    let depth = 1
    let i = m.index + m[0].length
    while (i < text.length && depth > 0) {
      if (text[i] === '{') depth++
      else if (text[i] === '}') depth--
      i++
    }
    out += text.slice(last, m.index)
    last = i
  }
  return out + text.slice(last)
}

const WHOLE = '(the whole stylesheet)'
const BASELINE_FILE = 'styling-baseline.json'

type Baseline = {
  stylesheets: Record<string, string[]>
  inlineStyles: Record<string, number>
}

/**
 * An app styles with Tailwind classes on its elements; its theme values live in the theme (`@theme`). A stylesheet of
 * its own, a class selector, an `@utility` class or a `style` prop with a literal value hides the design from the
 * design panel, which reads the classes of an element. What an app already has is frozen in `styling-baseline.json`
 * at the workspace root (written on the first run, and rewritten smaller as it is converted); anything beyond it fails.
 */
export const runStylingChecks = (workspaceRoot: string): ValidateFinding[] => {
  const stylesheets: Baseline['stylesheets'] = {}
  const inlineStyles: Baseline['inlineStyles'] = {}
  for (const frontend of findFrontends(workspaceRoot)) {
    const src = join(frontend.dir, 'src')
    for (const file of cssFilesIn(src)) {
      const css = readFileSync(file, 'utf8')
      const where = posix(relative(workspaceRoot, file))
      stylesheets[where] = importsTailwind(css) ? customClassesOf(css) : [WHOLE]
    }
    for (const file of sourceFilesIn(src)) {
      const n = staticInlineStyles(readFileSync(file, 'utf8'))
      if (n) inlineStyles[posix(relative(workspaceRoot, file))] = n
    }
  }
  const path = join(workspaceRoot, BASELINE_FILE)
  const current: Baseline = { stylesheets: {}, inlineStyles }
  for (const [file, classes] of Object.entries(stylesheets))
    if (classes.length) current.stylesheets[file] = classes
  if (!existsSync(path)) {
    writeFileSync(path, JSON.stringify(current, null, 2) + '\n')
    return []
  }
  let baseline: Baseline
  try {
    baseline = JSON.parse(readFileSync(path, 'utf8')) as Baseline
  } catch {
    baseline = { stylesheets: {}, inlineStyles: {} }
  }
  const findings: ValidateFinding[] = []
  const fail = (file: string, message: string, fixHint: string) =>
    findings.push({
      id: 'app-custom-css',
      severity: 'error',
      message,
      path: join(workspaceRoot, file),
      fixHint,
    })
  for (const [file, classes] of Object.entries(current.stylesheets)) {
    const known = new Set(baseline.stylesheets?.[file] ?? [])
    const added = classes.filter((c) => !known.has(c))
    if (!added.length) continue
    fail(
      file,
      added.includes(WHOLE)
        ? `${file}: a stylesheet of its own. Apps style with Tailwind classes on the element`
        : `${file}: new hand-written ${added.slice(0, 4).join(', ')}${added.length > 4 ? ` and ${added.length - 4} more` : ''}. Apps style with Tailwind classes on the element`,
      'Put the utilities in className and the shared colours, fonts and sizes in the theme (@theme in the Tailwind entry stylesheet). Only @theme tokens, @font-face and @layer base element resets belong in a stylesheet.'
    )
  }
  for (const [file, n] of Object.entries(current.inlineStyles)) {
    const allowed = baseline.inlineStyles?.[file] ?? 0
    if (n > allowed)
      fail(
        file,
        `${file}: ${n - allowed} new style prop${n - allowed > 1 ? 's' : ''} with literal values. Apps style with Tailwind classes on the element`,
        'Use classes with arbitrary values (mt-[24px], text-[#a3132f]). A style prop is for values computed at run time or a custom property (style={{ "--w": value }} with w-[var(--w)]).'
      )
  }
  const shrank =
    Object.keys(baseline.stylesheets ?? {}).some(
      (f) =>
        !(f in current.stylesheets) ||
        current.stylesheets[f].length < baseline.stylesheets[f].length
    ) ||
    Object.entries(baseline.inlineStyles ?? {}).some(
      ([f, n]) => (current.inlineStyles[f] ?? 0) < n
    )
  if (!findings.length && shrank)
    writeFileSync(path, JSON.stringify(current, null, 2) + '\n')
  return findings
}

export const hasAppStyles = (workspaceRoot: string): boolean =>
  findFrontends(workspaceRoot).some((f) => existsSync(join(f.dir, 'src')))
