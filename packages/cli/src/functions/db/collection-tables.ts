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
 * or is an addon whose handlers do their own writing. A collections file that
 * is present and does not load is an error.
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
  } catch (error: any) {
    // Going on without the collections would plan the dates they added as
    // columns that left the declaration, and propose to drop them.
    throw new Error(
      `${COLLECTIONS_FILE} could not be loaded: ${error?.message ?? error}. ` +
        `The db commands need it to know which tables back a collection, so fix it first.`
    )
  }
}
