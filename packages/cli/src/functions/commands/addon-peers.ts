import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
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

/**
 * The `@pikku/*` packages that `packageNames` bring in, directly or through
 * another one, whose `@pikku/*` peers the installed versions do not satisfy.
 * The package manager only warns about these, and the app then fails at start
 * on an export its older `@pikku/core` does not have.
 *
 * knowledge: addons-add-refuses-a-package-the-installed-pikku-does-not-fit
 */
export const peerMismatches = (
  appDir: string,
  packageNames: string[]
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

export const peerMismatchLine = (mismatch: PeerMismatch): string =>
  `${mismatch.package}@${mismatch.version} needs ${mismatch.peer} ${mismatch.required}, and this project has ${mismatch.found ?? 'none'}`
