import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import semver from 'semver'
import { findInstalledPackageDir } from '@pikku/inspector'

export type PeerMismatch = {
  package: string
  version: string
  peer: string
  required: string
  /** The version the package would load, or null when there is none. */
  found: string | null
}

const isPikkuPackage = (name: string) => name.startsWith('@pikku/')

const manifestOf = (dir: string): any =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))

/**
 * The real folder of a package as `from` would load it. Real, because pnpm and
 * Bun's isolated linker put a package's own dependencies beside the folder the
 * link points to.
 */
const packageDirFrom = (from: string, name: string): string | null => {
  const dir = findInstalledPackageDir([from], name)
  return dir ? realpathSync(dir) : null
}

/** The `@pikku/*` packages the app can load now, by name. */
export const installedPikkuPackages = (appDir: string): Set<string> => {
  const names = new Set<string>()
  for (let dir = appDir; ; dir = dirname(dir)) {
    const scope = join(dir, 'node_modules', '@pikku')
    if (existsSync(scope))
      for (const name of readdirSync(scope)) names.add(`@pikku/${name}`)
    if (dirname(dir) === dir) return names
  }
}

/**
 * The `@pikku/*` packages that `packageNames` bring in, directly or through
 * another one, whose `@pikku/*` peers the installed versions do not satisfy.
 * The package manager only warns about these, and the app then fails at start
 * on an export its older `@pikku/core` does not have. A peer the package manager
 * installed along with them counts as brought in; one in `before` was the
 * project's own.
 *
 * knowledge: addons-add-refuses-a-package-the-installed-pikku-does-not-fit
 */
export const peerMismatches = (
  appDir: string,
  packageNames: string[],
  before: Set<string>
): PeerMismatch[] => {
  const mismatches: PeerMismatch[] = []
  const seen = new Set<string>()
  const visit = (from: string, name: string) => {
    const dir = packageDirFrom(from, name)
    if (!dir || seen.has(dir)) return
    seen.add(dir)
    const manifest = manifestOf(dir)
    for (const [peer, required] of Object.entries<string>(
      manifest.peerDependencies ?? {}
    )) {
      if (!isPikkuPackage(peer) || !semver.validRange(required)) continue
      const peerDir = packageDirFrom(dir, peer) ?? packageDirFrom(appDir, peer)
      const found: string | null = peerDir ? manifestOf(peerDir).version : null
      if (peerDir && !before.has(peer)) visit(dir, peer)
      if (!found && manifest.peerDependenciesMeta?.[peer]?.optional) continue
      if (
        found &&
        semver.satisfies(found, required, { includePrerelease: true })
      )
        continue
      mismatches.push({
        package: name,
        version: manifest.version,
        peer,
        required,
        found,
      })
    }
    for (const dependency of Object.keys({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
    })) {
      if (isPikkuPackage(dependency)) visit(dir, dependency)
    }
  }
  for (const name of packageNames) visit(appDir, name)
  return mismatches
}

/**
 * The project has a version past the range. The package was made for an older
 * Pikku, which often still works and which no update of the project can fix.
 */
export const isPastRange = ({ found, required }: PeerMismatch): boolean =>
  !!found && semver.gtr(found, required, { includePrerelease: true })

export const peerMismatchLine = (mismatch: PeerMismatch): string =>
  `${mismatch.package}@${mismatch.version} needs ${mismatch.peer} ${mismatch.required}, and this project has ${mismatch.found ?? 'none'}`

/** What to do about mismatches that stop an add, without a full stop. */
export const peerAdvice = (mismatches: PeerMismatch[]): string => {
  const missing = [
    ...new Set(mismatches.filter((m) => !m.found).map((m) => m.peer)),
  ]
  const steps = [
    ...(missing.length ? [`install ${missing.join(' and ')}`] : []),
    ...(mismatches.some((m) => m.found)
      ? ["run `pikku update --update` to update this project's Pikku packages"]
      : []),
  ]
  return `To add it, first ${steps.join(', and ')}`
}
