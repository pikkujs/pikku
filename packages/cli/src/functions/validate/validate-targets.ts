import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

export type ValidateTarget = {
  /** Absolute directory the check runs against. */
  dir: string
  /** How the target is named in output — repo-relative, or "." for the root. */
  label: string
  /** The nearest project it belongs to, once that is known. */
  project?: string
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.pikku',
  '.pikku-runtime',
  'coverage',
  '.next',
  '.yarn',
])

/**
 * Every directory under `root` that holds a package.json.
 *
 * Walking beats reading the `workspaces` globs: the field is an array in one
 * repo and `{ packages: [...] }` in the next, spells the same layout as
 * `packages/**` or as six explicit globs, and a package that is real but
 * unlisted is exactly the kind of thing worth validating. Over-collecting is
 * harmless here because the preconditions decide what actually runs.
 */
export async function discoverTargets(
  root: string,
  maxDepth = 5
): Promise<ValidateTarget[]> {
  const targets: ValidateTarget[] = []

  const visit = async (dir: string, depth: number): Promise<void> => {
    if (existsSync(join(dir, 'package.json'))) {
      targets.push({ dir, label: relative(root, dir) || '.' })
    }
    if (depth >= maxDepth) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      await visit(join(dir, entry.name), depth + 1)
    }
  }

  await visit(root, 0)
  return targets
}
