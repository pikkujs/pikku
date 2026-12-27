import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { join } from 'path'
import { addonPackageName } from './addons.js'

export interface WiredAddon {
  /** The file that calls wireAddon, absolute. */
  file: string
  packageName: string
  /** The name the app wires it under, which other add-ons' `uses` point at. */
  name: string
  /** The wired names of the add-ons it uses. */
  uses: string[]
  /** Whether the file holds this one call and nothing else but imports and comments. */
  alone: boolean
}

interface SourceFile {
  file: string
  /** The file without its comments. */
  code: string
}

/** A string literal, single- or double-quoted. */
const STRING = `'([^']+)'|"([^"]+)"`

const SOURCE = /\.[cm]?tsx?$/
const GENERATED = /\.gen\.[cm]?tsx?$|\.d\.[cm]?ts$/
const SKIPPED_DIRS = new Set(['node_modules', 'dist'])

/** The index just past the string literal that opens at `at`. */
const pastString = (text: string, at: number): number => {
  let i = at + 1
  while (i < text.length && text[i] !== text[at]) i += text[i] === '\\' ? 2 : 1
  return i + 1
}

const isQuote = (char: string | undefined): boolean =>
  char === "'" || char === '"' || char === '`'

const withoutComments = (text: string): string => {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (isQuote(text[i])) {
      const next = pastString(text, i)
      out += text.slice(i, next)
      i = next
    } else if (text.startsWith('//', i)) {
      const next = text.indexOf('\n', i)
      i = next < 0 ? text.length : next
    } else if (text.startsWith('/*', i)) {
      const next = text.indexOf('*/', i + 2)
      out += ' '
      i = next < 0 ? text.length : next + 2
    } else out += text[i++]
  }
  return out
}

/** Every `wireAddon(...)` call: where it starts and ends, and its own fields with nested objects left out. */
const wireCalls = (
  code: string
): { start: number; end: number; text: string; own: string }[] => {
  const calls: { start: number; end: number; text: string; own: string }[] = []
  for (const match of code.matchAll(/(?<![\w$.])wireAddon\s*\(/g)) {
    let i = match.index + match[0].length
    let depth = 1
    let own = ''
    while (i < code.length && depth > 0) {
      const next = isQuote(code[i]) ? pastString(code, i) : i + 1
      if ('([{'.includes(code[i]!)) depth++
      if (')]}'.includes(code[i]!)) depth--
      // Inside `(` is depth 1, inside its object literal depth 2.
      if (depth <= 2) own += code.slice(i, next)
      i = next
    }
    calls.push({
      start: match.index,
      end: i,
      text: code.slice(match.index, i),
      own,
    })
  }
  return calls
}

const stringField = (own: string, key: string): string | undefined => {
  const match = own.match(new RegExp(`\\b${key}:\\s*(?:${STRING})`))
  return match?.[1] ?? match?.[2]
}

/** The wired names in a call's `uses` map, `{ alias: wired name }`. */
const usedNames = (call: string): string[] => {
  const body = call.match(/\buses:\s*\{([^}]*)\}/)?.[1] ?? ''
  return [...body.matchAll(new RegExp(`:\\s*(?:${STRING})`, 'g'))].map(
    (m) => m[1] ?? m[2]!
  )
}

const IMPORTS = /^\s*import\b[^'"]*(?:'[^']*'|"[^"]*")[ \t]*;?/gm

/** The hand-written source files under `dir`. */
const sourceFiles = (dir: string): SourceFile[] => {
  if (!existsSync(dir)) return []
  const found: SourceFile[] = []
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : 1
  )
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name))
        found.push(...sourceFiles(path))
    } else if (SOURCE.test(entry.name) && !GENERATED.test(entry.name)) {
      found.push({
        file: path,
        code: withoutComments(readFileSync(path, 'utf8')),
      })
    }
  }
  return found
}

const wiredIn = ({ file, code }: SourceFile): WiredAddon[] => {
  const calls = wireCalls(code)
  return calls.flatMap((call) => {
    const packageName = stringField(call.own, 'package')
    const name = stringField(call.own, 'name')
    if (!packageName || !name) return []
    const rest = (code.slice(0, call.start) + code.slice(call.end))
      .replace(IMPORTS, '')
      .replace(/[;\s]/g, '')
    return [
      { file, packageName, name, uses: usedNames(call.text), alone: !rest },
    ]
  })
}

/** Every add-on wired in the hand-written source files under `dir`. */
export const wiredAddons = (dir: string): WiredAddon[] =>
  sourceFiles(dir).flatMap(wiredIn)

/** Whether a file imports the package, or a path inside it. */
const importsPackage = (code: string, packageName: string): boolean => {
  const name = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(
    `\\b(?:from|import|require)\\s*\\(?\\s*['"]${name}(?:/[^'"]*)?['"]`
  ).test(code)
}

export interface RemoveAddonOptions {
  arg: string
  /** The app's source folder: every file in it that wires or imports an add-on is read. */
  sourceDir: string
  /** Package directories whose package.json may hold the dependency. */
  packageDirs: string[]
  /** The folder that holds the lockfile, when it is not one of `packageDirs`. */
  installDir?: string
  /** Runs `<package manager> remove` in a directory; returns whether it worked. */
  removeDependency: (packageName: string, dir: string) => boolean
  /** Runs `pikku all`; returns whether it worked. */
  regenerate: () => boolean
  log: (line: string) => void
}

export type RemoveAddonResult =
  | { ok: true; packageName: string; file: string }
  | { ok: false; reason: string }

/** The files a package manager rewrites when it removes a dependency. */
const KEPT_FILES = [
  'package.json',
  'bun.lock',
  'bun.lockb',
  'pnpm-lock.yaml',
  'yarn.lock',
  'package-lock.json',
]

const dependsOn = (packageDir: string, packageName: string): boolean => {
  try {
    const pkg = JSON.parse(
      readFileSync(join(packageDir, 'package.json'), 'utf8')
    )
    return !!(
      pkg.dependencies?.[packageName] ??
      pkg.devDependencies?.[packageName] ??
      pkg.optionalDependencies?.[packageName]
    )
  } catch {
    return false
  }
}

const refuse = (reason: string): RemoveAddonResult => ({
  ok: false,
  reason: `${reason} Nothing was changed.`,
})

/**
 * Unwires an add-on: removes the package, deletes the file that wires it, and
 * regenerates. The package stays when the app wires it a second time. It never
 * touches the database or the saved keys, so adding the add-on back finds its
 * data where it was.
 */
export function removeAddon(options: RemoveAddonOptions): RemoveAddonResult {
  const { arg } = options
  const files = sourceFiles(options.sourceDir)
  const wired = files.flatMap(wiredIn)
  // A wired name is exact, so it wins over the short-name expansion (stripe -> @pikku/addon-stripe).
  const named = wired.filter((addon) => addon.name === arg)
  const matches = named.length
    ? named
    : wired.filter((addon) =>
        [arg, addonPackageName(arg)].includes(addon.packageName)
      )
  const target = matches[0]
  if (!target) {
    return {
      ok: false,
      reason: `${arg} is not wired in this app, so there is nothing to remove.`,
    }
  }
  const { packageName, file } = target
  if (matches.length > 1) {
    return refuse(
      `${arg} is wired more than once: ${matches
        .map((addon) => `${addon.name} (${addon.file})`)
        .join(', ')}. Name the one to remove.`
    )
  }
  const users = wired.filter(
    (addon) => addon !== target && addon.uses.includes(target.name)
  )
  if (users.length) {
    return refuse(
      `${packageName} is used by ${users
        .map((addon) => addon.packageName)
        .join(
          ', '
        )}. Remove ${users.length === 1 ? 'that one' : 'those'} first.`
    )
  }
  // A file that holds anything else is the developer's own: it is never deleted whole.
  if (!target.alone) {
    return refuse(
      `${file} holds more than the wiring of ${target.name}, so it was left alone. Remove that wireAddon call from it by hand, then run the package manager's remove if nothing else needs ${packageName}.`
    )
  }
  const stillWired = wired.some(
    (addon) => addon !== target && addon.packageName === packageName
  )
  const importers = files.filter(
    (source) => source.file !== file && importsPackage(source.code, packageName)
  )
  if (!stillWired && importers.length) {
    return refuse(
      `${packageName} is imported by ${importers
        .map((source) => source.file)
        .join(', ')}, which would break without it. Take it out of there first.`
    )
  }

  // Everything this touches, as bytes, so a failure part way (the second package folder, say) puts all of it back.
  const dirs = stillWired
    ? []
    : options.packageDirs.filter((dir) => dependsOn(dir, packageName))
  const keptDirs = new Set(dirs)
  if (dirs.length && options.installDir) keptDirs.add(options.installDir)
  const kept = new Map<string, Buffer>()
  for (const dir of keptDirs)
    for (const name of KEPT_FILES) {
      const path = join(dir, name)
      if (existsSync(path)) kept.set(path, readFileSync(path))
    }

  if (stillWired) {
    options.log(
      `${packageName} is still wired under another name, so the package stays installed.`
    )
  } else if (!dirs.length) {
    options.log(
      `No package.json in ${options.packageDirs.join(', ')} lists ${packageName}, so no package was removed. If it is declared elsewhere (a workspace root, say), remove it there.`
    )
  }
  for (const dir of dirs) {
    if (!options.removeDependency(packageName, dir)) {
      for (const [path, bytes] of kept) writeFileSync(path, bytes)
      return {
        ok: false,
        reason: `Removing ${packageName} from ${dir} failed. The add-on is still wired, and the package.json and lockfile were put back. Run your package manager's install to be sure the package is still there.`,
      }
    }
  }
  rmSync(file, { force: true })
  options.log(`removed ${file}`)
  if (!options.regenerate()) {
    return {
      ok: false,
      reason: `${target.name} was removed, but pikku all failed. Run pikku all and fix what it reports.`,
    }
  }
  options.log(
    'Your data is kept: no tables were dropped and saved keys were not deleted, so adding it back finds everything as it was. An add-on whose source is in this project keeps its folder.'
  )
  return { ok: true, packageName, file }
}
