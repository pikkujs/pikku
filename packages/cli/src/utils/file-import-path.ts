import { existsSync, readFileSync } from 'fs'
import { relative, dirname, join, posix, resolve } from 'path'

const toPosix = (nativePath: string): string => nativePath.replace(/\\/g, '/')

const withoutExtension = (path: string): string =>
  path.replace(/\.d\.ts$|\.js$/, '')

/**
 * A type declared in a built package's `.d.ts` is imported through the
 * `exports` entry that is that very file (`@acme/lib/library` for
 * `dist/library.d.ts`), else the one whose index sits in the same directory:
 * `@pikku/core/trigger` for `dist/wirings/trigger/webhook-source.types.d.ts`.
 * A path into `dist/` is not exported, so a consumer cannot resolve it.
 */
const exportedSubpath = (to: string): string | undefined => {
  if (!to.endsWith('.d.ts')) return undefined
  const file = resolve(to)
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const packageJson = join(dir, 'package.json')
    if (!existsSync(packageJson)) continue
    const { name, exports } = JSON.parse(readFileSync(packageJson, 'utf-8'))
    if (!name || !exports || typeof exports !== 'object') return undefined
    const fileDir = toPosix(relative(dir, dirname(file)))
    // Condition keys at the top level (`{ "import": ... }`) describe `.` alone.
    const subpaths = Object.keys(exports).some((key) => key.startsWith('.'))
      ? exports
      : { '.': exports }
    const module = withoutExtension(toPosix(relative(dir, file)))
    let beside: string | undefined
    for (const [subpath, entry] of Object.entries<any>(subpaths)) {
      if (subpath !== '.' && !subpath.startsWith('./')) continue
      if (subpath.includes('*')) continue
      const target =
        typeof entry === 'string'
          ? entry
          : (entry?.types ?? entry?.import ?? entry?.default)
      if (typeof target !== 'string') continue
      const built = posix.normalize(target)
      const specifier = `${name}${subpath.slice(1)}`
      if (withoutExtension(built) === module) return specifier
      if (
        /\/index\.(d\.ts|js)$/.test(built) &&
        posix.dirname(built) === fileDir
      ) {
        beside ??= specifier
      }
    }
    return beside
  }
  return undefined
}

export const getFileImportRelativePath = (
  from: string,
  to: string,
  packageMappings: Record<string, string>,
  /** When true, packageMappings are never applied — always emit relative paths.
   *  Use for generated files that live outside the workspace (e.g. .deploy/)
   *  where package-name imports can't be resolved by the bundler. */
  forceRelative = false
): string => {
  // `to` is normally a file on disk, but the bootstrap zero state records core's
  // types as `typePath: '@pikku/core'` — already an import specifier. Doing path
  // arithmetic on one yields a directory that does not exist ('../../@pikku/core')
  // and, being extensionless, one that nodenext then refuses to resolve. The
  // node_modules branch below cannot catch these: a bare specifier has no
  // 'node_modules/' in it to key off.
  if (!to.startsWith('.') && !to.startsWith('/') && !/^[a-zA-Z]:/.test(to)) {
    return to
  }

  const exported = exportedSubpath(to)
  if (exported) return exported

  // An import specifier is always forward-slashed: `..\\src\\update.ts` from
  // Windows' path.relative would read `\\u` as a unicode escape.
  let filePath = toPosix(relative(dirname(from), to))
  if (!/^\.+\//.test(filePath)) {
    filePath = `./${filePath}`
  }

  if (filePath.includes('node_modules/')) {
    // An isolated store (bun's node_modules/.bun, pnpm's node_modules/.pnpm)
    // nests a second node_modules inside the first, so the package specifier
    // follows the last separator rather than the first.
    const nodeModulesIndex = filePath.lastIndexOf('node_modules/')
    filePath = filePath.substring(nodeModulesIndex + 'node_modules/'.length)

    if (filePath.startsWith('@types/')) {
      filePath = filePath.substring('@types/'.length)
      const parts = filePath.split('/')
      if (parts[0].includes('__')) {
        const [scope, name] = parts[0].split('__')
        parts[0] = `@${scope}/${name}`
        filePath = parts.join('/')
      }
    }

    if (filePath.endsWith('.d.ts')) {
      filePath = filePath.slice(0, -5)
    } else if (filePath.endsWith('.ts')) {
      filePath = filePath.slice(0, -3) + '.js'
    }

    filePath = filePath.replace(/\/index$/, '').replace(/\/index\.js$/, '')
    return filePath
  }

  const absolutePath = toPosix(resolve(dirname(from), to))
  const fromAbsolutePath = toPosix(resolve(dirname(from)))

  // Check if both files are in the same package directory
  // If so, skip packageMappings to use relative paths
  // Skip '.' key — it matches any dot character in paths and is too generic for substring matching
  let inSamePackage = false
  for (const [path] of Object.entries(packageMappings)) {
    if (path === '.') continue
    if (absolutePath.includes(path) && fromAbsolutePath.includes(path)) {
      inSamePackage = true
      break
    }
  }

  // Only apply packageMappings if files are not in the same package
  if (!inSamePackage && !forceRelative) {
    for (const [path, packageName] of Object.entries(packageMappings)) {
      if (path === '.') continue
      if (absolutePath.includes(path)) {
        // Use string slicing instead of regex to avoid ReDoS and ensure correct behavior
        const pathIndex = absolutePath.indexOf(path)
        filePath = packageName + absolutePath.slice(pathIndex + path.length)
        break
      }
    }
  }

  // if (usesPackageName) {
  //   return filePath.replace('.ts', '')
  // }
  return filePath.replace('.ts', '.js')
}
