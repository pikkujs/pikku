import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The leaf `db/tables.ts` imports `defineTables` and its types from. */
export const DB_LEAF = 'db'

/**
 * `#pikku/db` forwards what an app needs from `@pikku/core/db` to declare its
 * tables: `defineTables`, the declaration types, `ColumnAnnotation` and
 * `TableAnnotations`.
 *
 * It is a plain forwarder and depends on nothing generated, which is the point:
 * the CLI loads `db/tables.ts` to produce the other files in this directory, so
 * the leaf `db/tables.ts` imports has to exist before that load, on a clone with
 * no `.pikku` at all.
 */
export const serializeDbLeaf = (): string => `/**
 * Subpath entry — \`#pikku/${DB_LEAF}\` resolves here.
 *
 * Forwards \`@pikku/core/db\` so \`db/tables.ts\` reaches Pikku through the
 * generated alias like the rest of the app. Written before \`db/tables.ts\` is
 * loaded, so it exists on a fresh clone.
 */

export * from '@pikku/core/db'
`

/** Where the forwarder lives for a generated tree rooted at `outDir`. */
export const dbLeafFile = (outDir: string): string =>
  join(outDir, DB_LEAF, 'index.ts')

/**
 * Write the `#pikku/db` forwarder, leaving the file alone when it is already
 * right so a watcher sees no change. Synchronous and dependency free: every
 * command that loads `db/tables.ts` calls it first.
 */
export const ensureDbLeaf = (outDir: string): string => {
  const file = dbLeafFile(outDir)
  const content = serializeDbLeaf()
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return file
  mkdirSync(join(outDir, DB_LEAF), { recursive: true })
  writeFileSync(file, content, 'utf8')
  return file
}
