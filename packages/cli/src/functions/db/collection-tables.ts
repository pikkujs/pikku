import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  COLLECTIONS_FILE,
  loadCollectionDeclaration,
} from '../wirings/collections/load-collection-declaration.js'

/**
 * Whether the package is an addon that ships collection handlers. Its handlers
 * write its own tables, so the framework does not add columns to them.
 */
const shipsCollectionHandlers = (rootDir: string): boolean => {
  try {
    const exported = JSON.parse(
      readFileSync(join(rootDir, 'package.json'), 'utf8')
    ).exports
    return Boolean(
      exported && typeof exported === 'object' && './collections' in exported
    )
  } catch {
    return false
  }
}

/**
 * The names `db/collections.ts` declares, which are the tables the app's own
 * collections run over (a name that is no table is an addon's collection and
 * is ignored where this is used). Empty when the project has no collections,
 * or is an addon whose handlers do their own writing.
 */
export const collectionTableNames = async (
  rootDir: string
): Promise<string[]> => {
  if (!existsSync(join(rootDir, COLLECTIONS_FILE))) return []
  if (shipsCollectionHandlers(rootDir)) return []
  try {
    const declaration = (await loadCollectionDeclaration(rootDir)) ?? {}
    // An entry with `from` is an addon's collection, over no table of the app.
    return Object.entries(declaration).flatMap(([name, entry]) =>
      entry &&
      typeof entry === 'object' &&
      typeof (entry as { from?: unknown }).from === 'string'
        ? []
        : [name]
    )
  } catch {
    // A collections file that does not load is reported by the collections
    // commands; the db commands go on without the dates.
    return []
  }
}
