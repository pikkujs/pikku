import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  ADDONS_META_FILE,
  type AddonsMeta,
} from '../wirings/functions/serialize-addon-types.js'
import { MOCKS_DIR, type AddonMocksSource } from './read.js'
import type { RemoteContract } from './addon-functions.js'

export const readAddonsMeta = (pikkuDir: string): AddonsMeta => {
  try {
    return JSON.parse(readFileSync(join(pikkuDir, ADDONS_META_FILE), 'utf8'))
  } catch {
    return {}
  }
}

export const findPackageDir = (
  pkg: string,
  from: string[]
): string | undefined => {
  for (const start of from) {
    let dir = resolve(start)
    while (true) {
      const candidate = join(dir, 'node_modules', pkg)
      if (existsSync(join(candidate, 'package.json')))
        return realpathSync(candidate)
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return undefined
}

export const addonMockSources = (
  addons: Iterable<[string, { package: string; remote?: boolean }]>,
  from: string[]
): AddonMocksSource[] =>
  [...addons].flatMap(([namespace, addon]) => {
    if (addon.remote) return []
    const pkgDir = findPackageDir(addon.package, from)
    return pkgDir
      ? [{ namespace, package: addon.package, dir: join(pkgDir, MOCKS_DIR) }]
      : []
  })

export const projectAddonMockSources = (
  rootDir: string,
  outDir: string
): AddonMocksSource[] => {
  const pikkuDir = resolve(rootDir, outDir)
  return addonMockSources(Object.entries(readAddonsMeta(pikkuDir)), [
    dirname(pikkuDir),
    rootDir,
  ])
}

const CONTRACT_META = ['function', 'pikku-functions-meta.gen.json']

/**
 * Reads a remote addon's contract: the function meta of the SDK the project
 * builds against, each entry carrying its `outputSchema`. A versioned wiring
 * (`@scope/name@^1.0.0`) has its SDK where `pikku all` extracted it,
 * `.pikku/remote/<name>@<version>/`, at the version `pikku-addons.lock` pins and
 * with the lock's integrity marker. A bare one is an installed package: its own
 * packed SDK (`.pikku/sdk/`, or under `dist/`), or the SDK itself installed as a
 * package. Every directory must hold a `manifest.json` naming the package.
 */
export const remoteContractReader = (
  rootDir: string,
  from: string[],
  readJson: (path: string) => unknown
): RemoteContract => {
  const readText = (path: string) => {
    try {
      return readFileSync(path, 'utf8').trim()
    } catch {
      return undefined
    }
  }
  return (pkg) => {
    const dirs: string[] = []
    const lock = readJson(join(rootDir, 'pikku-addons.lock')) as
      | { sdks?: Record<string, { version?: unknown; integrity?: unknown }> }
      | undefined
    const locked =
      lock?.sdks && Object.hasOwn(lock.sdks, pkg) ? lock.sdks[pkg] : undefined
    if (locked && typeof locked.version === 'string') {
      const dir = join(rootDir, '.pikku', 'remote', `${pkg}@${locked.version}`)
      if (readText(join(dir, '.integrity')) === locked.integrity) dirs.push(dir)
    }
    const pkgDir = findPackageDir(pkg, from)
    if (pkgDir)
      dirs.push(
        join(pkgDir, '.pikku', 'sdk'),
        join(pkgDir, 'dist', '.pikku', 'sdk'),
        pkgDir
      )
    for (const dir of dirs) {
      const manifest = readJson(join(dir, 'manifest.json')) as
        { name?: unknown } | undefined
      if (manifest?.name !== pkg) continue
      const meta = readJson(join(dir, ...CONTRACT_META))
      if (meta && typeof meta === 'object' && !Array.isArray(meta))
        return meta as Record<string, Record<string, unknown>>
    }
    return undefined
  }
}
