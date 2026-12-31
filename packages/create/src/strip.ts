import fs from 'fs'
import path from 'path'

/**
 * A template's files keyed by POSIX path relative to its root. Code files,
 * `package.json` and `template.json` carry their text; any other file is
 * `undefined` (it can be removed, but is never read or rewritten).
 */
export type TemplateFiles = Map<string, string | undefined>

/** What a template marks as website-only, from `template.json` → `strip`. */
export type StripManifest = {
  /** Globs of files to remove; `**` spans directories, `*` stays in one. */
  files: string[]
  /** Remove `// @snippet …` and `-- @snippet …` marker lines from code. */
  snippetMarkers: boolean
  /** Root package.json scripts to keep; every other script is removed. */
  scripts?: { keep: string[] }
}

export type StripResult = {
  files: TemplateFiles
  removed: string[]
  edited: string[]
  removedScripts: string[]
}

export const TEMPLATE_MANIFEST = 'template.json'

/**
 * Used when a template asks to be stripped but ships no `template.json`:
 * the rules the online shop has needed so far.
 */
export const DEFAULT_STRIP_MANIFEST: StripManifest = {
  files: [
    '**/*.example.*',
    '**/client-examples.ts',
    'pikku.example.config.json',
  ],
  snippetMarkers: true,
  scripts: {
    keep: [
      'prebuild',
      'build',
      'dev',
      'test',
      'tsc',
      'lint',
      'format',
      'format:check',
      'db:generate',
      'db:migrate',
      'db:reset',
      'validate',
    ],
  },
}

export class TemplateStripError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TemplateStripError'
  }
}

const CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.sql',
])

const IMPORTING_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
])

/** Whether the strip needs this file's text. */
export const isReadForStrip = (file: string) =>
  CODE_EXTENSIONS.has(path.posix.extname(file)) ||
  file === 'package.json' ||
  file === TEMPLATE_MANIFEST

export function globToRegExp(glob: string): RegExp {
  let source = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!
    if (char === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        source += '(?:.*/)?'
        i += 2
      } else {
        source += '.*'
        i += 1
      }
    } else if (char === '*') {
      source += '[^/]*'
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${source}$`)
}

/** Reads `template.json` → `strip`, refusing any shape it does not know. */
export function parseStripManifest(
  text: string | undefined
): StripManifest | undefined {
  if (text === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new TemplateStripError(
      `${TEMPLATE_MANIFEST} is not valid JSON: ${(error as Error).message}`
    )
  }
  const strip = (parsed as { strip?: unknown })?.strip
  if (strip === undefined) return undefined
  const fail = (why: string): never => {
    throw new TemplateStripError(`${TEMPLATE_MANIFEST} → strip: ${why}`)
  }
  if (typeof strip !== 'object' || strip === null) fail('must be an object')
  const { files, snippetMarkers, scripts, ...unknown } = strip as Record<
    string,
    unknown
  >
  const unknownKeys = Object.keys(unknown)
  if (unknownKeys.length) fail(`unknown key(s) ${unknownKeys.join(', ')}`)
  const isStrings = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((v) => typeof v === 'string')
  if (files !== undefined && !isStrings(files))
    fail('files must be an array of globs')
  if (snippetMarkers !== undefined && typeof snippetMarkers !== 'boolean')
    fail('snippetMarkers must be true or false')
  let keep: string[] | undefined
  if (scripts !== undefined) {
    const { keep: keepScripts, ...rest } = (scripts ?? {}) as Record<
      string,
      unknown
    >
    if (Object.keys(rest).length || !isStrings(keepScripts))
      fail('scripts must be { "keep": [script names] }')
    keep = keepScripts as string[]
  }
  return {
    files: (files as string[] | undefined) ?? [],
    snippetMarkers: (snippetMarkers as boolean | undefined) ?? false,
    ...(keep ? { scripts: { keep } } : {}),
  }
}

const SNIPPET_MARKER_LINE =
  /^[ \t]*(?:\/\/|--|#|\/\*|\{\/\*|<!--)[ \t]*@snippet\b[^\n]*(?:\r?\n|$)/gm
const LEFTOVER_SNIPPET_MARKER =
  /(?:\/\/|--|\/\*)[ \t]*@snippet[ \t]+(?:start|end|hide|show|keep|skip)\b/

export function removeSnippetMarkers(file: string, text: string): string {
  const stripped = text.replace(SNIPPET_MARKER_LINE, '')
  const leftover = stripped
    .split('\n')
    .findIndex((line) => LEFTOVER_SNIPPET_MARKER.test(line))
  if (leftover !== -1) {
    throw new TemplateStripError(
      `${file}:${leftover + 1} has a @snippet marker after code on the same line; only whole-line markers can be stripped.`
    )
  }
  return stripped
}

const IMPORT_SPECIFIERS = [
  /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]

export function importSpecifiers(text: string): string[] {
  const found = new Set<string>()
  for (const pattern of IMPORT_SPECIFIERS) {
    for (const match of text.matchAll(pattern)) found.add(match[1]!)
  }
  return [...found]
}

const withoutExtension = (file: string) =>
  file.replace(/\.(?:[mc]?[jt]sx?)$/, '')

/**
 * The removed file `specifier` (imported from `importer`) reaches, if any.
 * Relative specifiers are resolved the way TypeScript does for `.js` → `.ts`
 * and directory indexes. An alias (`@/…`, `~/…`, `#…`) is matched by its path
 * after the prefix, since the alias target is not known here.
 */
function removedTarget(
  importer: string,
  specifier: string,
  removed: Set<string>
): string | undefined {
  if (specifier.startsWith('.')) {
    const base = path.posix.normalize(
      path.posix.join(path.posix.dirname(importer), specifier)
    )
    const stem = withoutExtension(base)
    const candidates = [base]
    for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs']) {
      candidates.push(stem + ext, `${base}/index${ext}`)
    }
    return candidates.find((candidate) => removed.has(candidate))
  }
  const alias = /^(?:@\/|~\/|#[^/]*\/)(.+)$/.exec(specifier)
  if (!alias) return undefined
  const tail = withoutExtension(alias[1]!)
  return [...removed].find((file) => {
    const stem = withoutExtension(file)
    return stem === tail || stem.endsWith(`/${tail}`)
  })
}

const SCRIPT_REFERENCE =
  /\b(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?(?:--[\w-]+(?:[ =]\S+)?\s+)*([\w:.-]+)/g

function stripScripts(
  packageJson: string,
  keep: string[],
  removedFiles: Set<string>
): { text: string; removedScripts: string[] } {
  const manifest = JSON.parse(packageJson) as {
    scripts?: Record<string, string>
  }
  const scripts = manifest.scripts ?? {}
  const kept: Record<string, string> = {}
  const removedScripts: string[] = []
  for (const [name, command] of Object.entries(scripts)) {
    if (keep.includes(name)) kept[name] = command
    else removedScripts.push(name)
  }
  for (const [name, command] of Object.entries(kept)) {
    for (const match of command.matchAll(SCRIPT_REFERENCE)) {
      if (removedScripts.includes(match[1]!)) {
        throw new TemplateStripError(
          `package.json script "${name}" runs "${match[1]}", which the strip removes.`
        )
      }
    }
    const file = [...removedFiles].find((removed) => command.includes(removed))
    if (file) {
      throw new TemplateStripError(
        `package.json script "${name}" uses ${file}, which the strip removes.`
      )
    }
  }
  if (removedScripts.length === 0) return { text: packageJson, removedScripts }
  manifest.scripts = kept
  return {
    text: `${JSON.stringify(manifest, null, 2)}\n`,
    removedScripts,
  }
}

/**
 * Removes a template's website-only content: the files its manifest names,
 * `@snippet` marker lines, scripts outside the keep list, and the manifest
 * itself. Refuses — rather than leaving a broken app — when a kept file
 * imports a removed one or a kept script runs a removed script or file.
 */
export function stripTemplate(
  input: TemplateFiles,
  fallback: StripManifest = DEFAULT_STRIP_MANIFEST
): StripResult {
  const manifest = parseStripManifest(input.get(TEMPLATE_MANIFEST)) ?? fallback
  const patterns = manifest.files.map(globToRegExp)
  const removed = new Set<string>()
  for (const file of input.keys()) {
    if (
      file === TEMPLATE_MANIFEST ||
      patterns.some((pattern) => pattern.test(file))
    ) {
      removed.add(file)
    }
  }

  const broken: string[] = []
  for (const [file, text] of input) {
    if (removed.has(file) || text === undefined) continue
    if (!IMPORTING_EXTENSIONS.has(path.posix.extname(file))) continue
    for (const specifier of importSpecifiers(text)) {
      const target = removedTarget(file, specifier, removed)
      if (target) broken.push(`${file} imports '${specifier}' (${target})`)
    }
  }
  if (broken.length) {
    throw new TemplateStripError(
      `The strip would remove files that kept code imports:\n  ${broken.join('\n  ')}\nKeep those files, or move what the kept code needs out of them.`
    )
  }

  const files: TemplateFiles = new Map()
  const edited: string[] = []
  let removedScripts: string[] = []
  for (const [file, text] of input) {
    if (removed.has(file)) continue
    let next = text
    if (
      next !== undefined &&
      manifest.snippetMarkers &&
      CODE_EXTENSIONS.has(path.posix.extname(file))
    ) {
      next = removeSnippetMarkers(file, next)
    }
    if (next !== undefined && file === 'package.json' && manifest.scripts) {
      const result = stripScripts(next, manifest.scripts.keep, removed)
      next = result.text
      removedScripts = result.removedScripts
    }
    if (next !== text) edited.push(file)
    files.set(file, next)
  }

  return { files, removed: [...removed].sort(), edited, removedScripts }
}

/** Every file under `dir`, as `TemplateFiles` (text only where the strip reads it). */
export function readTemplateFiles(dir: string): TemplateFiles {
  const files: TemplateFiles = new Map()
  const walk = (relative: string) => {
    for (const entry of fs.readdirSync(path.join(dir, relative), {
      withFileTypes: true,
    })) {
      const file = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== '.git') walk(file)
      } else if (entry.isFile()) {
        files.set(
          file,
          isReadForStrip(file)
            ? fs.readFileSync(path.join(dir, file), 'utf8')
            : undefined
        )
      }
    }
  }
  walk('')
  return files
}

/** Strips the template in `dir` in place, then removes directories left empty. */
export function stripTemplateDir(
  dir: string,
  fallback?: StripManifest
): StripResult {
  const result = stripTemplate(readTemplateFiles(dir), fallback)
  for (const file of result.removed) {
    fs.rmSync(path.join(dir, file), { force: true })
    let parent = path.posix.dirname(file)
    while (parent !== '.') {
      const absolute = path.join(dir, parent)
      if (fs.readdirSync(absolute).length) break
      fs.rmdirSync(absolute)
      parent = path.posix.dirname(parent)
    }
  }
  for (const file of result.edited) {
    fs.writeFileSync(path.join(dir, file), result.files.get(file)!)
  }
  return result
}
