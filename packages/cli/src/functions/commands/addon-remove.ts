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
  /** The wireAddon file, absolute. */
  file: string
  packageName: string
  /** The name the app wires it under, which other add-ons' `uses` point at. */
  name: string
  text: string
}

const stringField = (text: string, key: string): string | undefined =>
  text.match(new RegExp(`${key}:\\s*'([^']+)'`))?.[1]

/** Every `*.addon.ts` in `dir` that wires an add-on. */
export function wiredAddons(dir: string): WiredAddon[] {
  if (!existsSync(dir)) return []
  const found: WiredAddon[] = []
  for (const entry of readdirSync(dir).sort()) {
    if (!entry.endsWith('.addon.ts')) continue
    const file = join(dir, entry)
    const text = readFileSync(file, 'utf8')
    const packageName = stringField(text, 'package')
    const name = stringField(text, 'name')
    if (packageName && name) found.push({ file, packageName, name, text })
  }
  return found
}

/** The wired add-on `arg` names: a package name, a short name (stripe), or the wired name. */
export function findWiredAddon(
  wired: WiredAddon[],
  arg: string
): WiredAddon | undefined {
  const packageName = addonPackageName(arg)
  return (
    wired.find((addon) => addon.packageName === packageName) ??
    wired.find((addon) => addon.packageName === arg || addon.name === arg)
  )
}

/** The other wired add-ons that name `target` in their `uses`. */
export function addonsUsing(
  wired: WiredAddon[],
  target: WiredAddon
): WiredAddon[] {
  return wired.filter(
    (addon) =>
      addon.file !== target.file &&
      addon.text.includes(`'${target.packageName}'`) &&
      /uses:\s*\{/.test(addon.text)
  )
}

export interface RemoveAddonOptions {
  arg: string
  /** Where the `*.addon.ts` files live. */
  addonsDir: string
  /** Package directories whose package.json may hold the dependency. */
  packageDirs: string[]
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

/**
 * Unwires an add-on: deletes the file that wires it, removes the package, and
 * regenerates. It never touches the database or the saved keys, so adding the
 * add-on back finds its data where it was.
 */
export function removeAddon(options: RemoveAddonOptions): RemoveAddonResult {
  const wired = wiredAddons(options.addonsDir)
  const target = findWiredAddon(wired, options.arg)
  if (!target) {
    return {
      ok: false,
      reason: `${options.arg} is not wired in this app, so there is nothing to remove.`,
    }
  }
  const users = addonsUsing(wired, target)
  if (users.length) {
    return {
      ok: false,
      reason: `${target.packageName} is used by ${users
        .map((addon) => addon.packageName)
        .join(
          ', '
        )}. Remove ${users.length === 1 ? 'that one' : 'those'} first. Nothing was changed.`,
    }
  }

  // A file that wires more than one add-on is the developer's own: it is never deleted whole.
  if ((target.text.match(/wireAddon\s*\(/g) ?? []).length > 1) {
    return {
      ok: false,
      reason: `${target.file} wires more than one add-on, so it was left alone. Remove the ${target.packageName} lines from it by hand, then run the package manager's remove. Nothing was changed.`,
    }
  }

  // Everything this touches, as bytes, so a failure part way (the second package folder, say) puts all of it back.
  const dirs = options.packageDirs.filter((dir) =>
    dependsOn(dir, target.packageName)
  )
  const kept = new Map<string, Buffer>()
  for (const dir of dirs)
    for (const name of KEPT_FILES) {
      const path = join(dir, name)
      if (existsSync(path)) kept.set(path, readFileSync(path))
    }
  const putBack = () => {
    for (const [path, bytes] of kept) writeFileSync(path, bytes)
    writeFileSync(target.file, target.text)
  }

  rmSync(target.file, { force: true })
  options.log(`removed ${target.file}`)
  for (const dir of dirs) {
    if (!options.removeDependency(target.packageName, dir)) {
      putBack()
      return {
        ok: false,
        reason: `Removing ${target.packageName} from ${dir} failed. Everything was put back as it was.`,
      }
    }
  }
  if (!options.regenerate()) {
    return {
      ok: false,
      reason: `${target.packageName} was removed, but pikku all failed. Run pikku all and fix what it reports.`,
    }
  }
  options.log(
    'Your data is kept: no tables were dropped and saved keys were not deleted, so adding it back finds everything as it was.'
  )
  return { ok: true, packageName: target.packageName, file: target.file }
}
