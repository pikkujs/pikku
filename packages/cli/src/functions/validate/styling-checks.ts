import { readdirSync, readFileSync } from 'node:fs'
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

/**
 * An app styles with Tailwind classes on its elements; its theme values live in the theme (`@theme`). A new
 * stylesheet, a `.module.css`, a class selector or an `@utility` class hides the design from the design panel, which
 * reads the classes of an element. Only the stylesheet that imports tailwindcss is allowed, and only for tokens, fonts
 * and element resets.
 */
export const runStylingChecks = (workspaceRoot: string): ValidateFinding[] => {
  const findings: ValidateFinding[] = []
  for (const frontend of findFrontends(workspaceRoot)) {
    for (const file of cssFilesIn(join(frontend.dir, 'src'))) {
      const where = posix(relative(workspaceRoot, file))
      const css = readFileSync(file, 'utf8')
      if (!importsTailwind(css)) {
        findings.push({
          id: 'app-custom-css',
          severity: 'error',
          message: `${where}: a stylesheet of its own. Apps style with Tailwind classes on the element`,
          path: file,
          fixHint:
            'Put the utilities in className, move colours, fonts and sizes the design reuses into the theme (@theme in the Tailwind entry stylesheet), and delete this file.',
        })
        continue
      }
      const classes = customClassesOf(css)
      if (classes.length) {
        findings.push({
          id: 'app-custom-css',
          severity: 'error',
          message: `${where}: hand-written ${classes.slice(0, 4).join(', ')}${classes.length > 4 ? ` and ${classes.length - 4} more` : ''}. Apps style with Tailwind classes on the element`,
          path: file,
          fixHint:
            'Put the utilities in className; keep only @theme tokens, @font-face and @layer base element resets in this file.',
        })
      }
    }
  }
  return findings
}

export const hasAppStyles = (workspaceRoot: string): boolean =>
  findFrontends(workspaceRoot).some(
    (f) => cssFilesIn(join(f.dir, 'src')).length > 0
  )
