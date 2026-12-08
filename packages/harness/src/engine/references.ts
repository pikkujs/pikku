import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ReferenceManifest } from '../reference.types.js'

/** Where a project's reference snapshots are, from its root. */
export const REFERENCES_DIR = 'artifacts/references'

export const REFERENCE_MANIFEST = 'reference.json'

/** A reference's id is its folder's name, so it is kept to what a folder safely is. */
export const REFERENCE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * The manifest in a folder's `reference.json`, or null when it is not one. The
 * file sits in a project that build agents write to, so it is checked, and its
 * `id` must be the folder it was found in.
 */
export const parseReferenceManifest = (
  text: string,
  folder: string
): ReferenceManifest | null => {
  let found: unknown
  try {
    found = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(found) || found.version !== 1) return null
  const { id, kind, input, source, parts, gatheredBy } = found
  if (id !== folder || !REFERENCE_ID.test(folder)) return null
  if (typeof kind !== 'string' || !kind) return null
  if (!isRecord(input) || !isRecord(source) || typeof source.at !== 'string')
    return null
  if (!Array.isArray(parts) || parts.some((part) => typeof part !== 'string'))
    return null
  return {
    version: 1,
    id,
    kind,
    input,
    source: {
      at: source.at,
      ...(typeof source.revision === 'string'
        ? { revision: source.revision }
        : {}),
    },
    ...(typeof gatheredBy === 'string' ? { gatheredBy } : {}),
    parts: parts as string[],
  }
}

/**
 * Every reference gathered into a project, by id. A folder with no manifest is
 * not a reference: what else lies under `artifacts/references/` says nothing.
 */
export const readReferences = async (
  project: string
): Promise<ReferenceManifest[]> => {
  const root = join(project, REFERENCES_DIR)
  const entries = await readdir(root, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    }
  )
  const found = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => {
        const text = await readFile(
          join(root, entry.name, REFERENCE_MANIFEST),
          'utf8'
        ).catch(() => null)
        return text === null ? null : parseReferenceManifest(text, entry.name)
      })
  )
  return found
    .filter((manifest): manifest is ReferenceManifest => manifest !== null)
    .sort((a, b) => a.id.localeCompare(b.id))
}
