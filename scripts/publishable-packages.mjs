// Every package `changeset publish` could publish: non-private, named, and
// under `packages/`. `recipes/`, `verifiers/` and `e2e/` are private by
// definition, so they are not walked at all.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const PACKAGE_ROOTS = ['packages']

export function findPackageJsons(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.deploy')
      continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) findPackageJsons(full, out)
    else if (entry === 'package.json') out.push(full)
  }
  return out
}

/** @returns {{ name: string, version: string | undefined, file: string }[]} sorted by name */
export function listPublishablePackages(root, roots = PACKAGE_ROOTS) {
  const packages = []
  for (const r of roots) {
    for (const file of findPackageJsons(join(root, r))) {
      let pkg
      try {
        pkg = JSON.parse(readFileSync(file, 'utf8'))
      } catch {
        continue
      }
      if (pkg.private === true || !pkg.name) continue
      packages.push({ name: pkg.name, version: pkg.version, file })
    }
  }
  return packages.sort((a, b) => a.name.localeCompare(b.name))
}
