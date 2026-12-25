import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LOCKFILES } from './update.js'

/** The packages a package.json lists, whatever the field. */
export const declaredPackages = (dir: string): Set<string> => {
  const path = join(dir, 'package.json')
  const manifest = existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))
    : {}
  return new Set(
    Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    })
  )
}

/**
 * The package.json and lock files in `dirs` as they are now. The returned
 * function puts them back byte for byte and removes the ones made since, so a
 * dependency the project already had survives an undone add.
 */
export const snapshotManifests = (dirs: string[]): (() => void) => {
  const names = ['package.json', ...LOCKFILES.map(([file]) => file)]
  const before = [...new Set(dirs)]
    .flatMap((dir) => names.map((name) => join(dir, name)))
    .map((path) => ({
      path,
      bytes: existsSync(path) ? readFileSync(path) : undefined,
    }))
  return () => {
    for (const { path, bytes } of before) {
      if (bytes) writeFileSync(path, bytes)
      else rmSync(path, { force: true })
    }
  }
}
