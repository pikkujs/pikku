import { lstatSync, readlinkSync, realpathSync } from 'node:fs'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path'
import type { ResolvedDb } from '../db/local-db.js'

/**
 * `path` with every symlink in it resolved, as far as it exists: a file that is
 * not there yet is judged by where its directory really is. A path as written
 * (`..`, a committed link, a linked directory) says nothing about where a file
 * lands.
 */
const realPath = (path: string, depth = 0): string => {
  const absolute = resolve(path)
  let existing = absolute
  const rest: string[] = []
  const exists = (p: string) => {
    try {
      lstatSync(p)
      return true
    } catch {
      return false
    }
  }
  while (!exists(existing)) {
    const parent = dirname(existing)
    if (parent === existing) return absolute
    rest.unshift(basename(existing))
    existing = parent
  }
  try {
    return join(realpathSync(existing), ...rest)
  } catch {
    // A link whose target is not there (yet): follow it by hand.
    if (depth > 20) return absolute
    return join(
      realPath(resolve(dirname(existing), readlinkSync(existing)), depth + 1),
      ...rest
    )
  }
}

/**
 * Whether a database belongs to `dir`, a throwaway worktree: a SQLite
 * file or embedded PGlite directory inside `dir`, which goes when the worktree
 * does. A Postgres server is not, however local its address, because
 * the worktree uses whatever URL its committed config names, which may be the
 * developer's own server; and a file outside `dir` is shared too.
 */
export const worktreeOwnsDatabase = (
  resolved: ResolvedDb | null,
  dir: string
): boolean => {
  const root = realPath(dir)
  const inside = (path: string) => {
    const rel = relative(root, realPath(path))
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  }
  if (!resolved) return false
  if (resolved.dialect === 'sqlite') return inside(resolved.dbFile)
  if (resolved.dialect === 'postgres') {
    return (
      resolved.mode === 'pglite' &&
      !!resolved.pgliteDir &&
      inside(resolved.pgliteDir)
    )
  }
  return false
}
