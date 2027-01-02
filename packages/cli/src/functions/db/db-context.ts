import { TABLES_FILE, declaredTableNames } from '@pikku/kysely/update'
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { loadUserConfigForDb } from '../commands/db-shared.js'
import { resolveDb } from './local-db.js'
import { loadTableDeclaration } from './table-declaration.js'

const silent = { error: () => {}, warn: () => {} }

/** The tables `db/tables.ts` names, or why it could not be read. */
async function declaredTables(
  rootDir: string,
  outDir: string
): Promise<{
  declared: string[]
  declareOnly: string[]
  error?: string
}> {
  try {
    const declaration = await loadTableDeclaration(rootDir, outDir)
    if (!declaration) return { declared: [], declareOnly: [] }
    const { managed, declareOnly } = declaredTableNames(declaration)
    return { declared: managed, declareOnly }
  } catch (error: any) {
    return { declared: [], declareOnly: [], error: error.message }
  }
}

/** The project's database context, for `pikku meta context` and `pikku meta db`. */
export async function databaseContext(config: {
  rootDir: string
  outDir: string
  sourceDirs: string[]
  runtimeDir?: string
  db?: Parameters<typeof resolveDb>[4]
}) {
  let dialect: string | null = null
  try {
    const userConfig = await loadUserConfigForDb({ config, logger: silent })
    dialect = userConfig
      ? (resolveDb(
          userConfig,
          config.rootDir,
          config.outDir,
          config.runtimeDir,
          config.db
        )?.dialect ?? null)
      : null
  } catch {
    // Context is for planning: a config that will not load is reported by the
    // commands that need it, and must not take the rest of the answer with it.
  }

  const generated = (file: string) =>
    relative(config.rootDir, join(config.outDir, 'db', file))

  return {
    dialect,
    tables: {
      file: TABLES_FILE,
      export: 'tables',
      exists: existsSync(join(config.rootDir, TABLES_FILE)),
      ...(await declaredTables(config.rootDir, config.outDir)),
    },
    types: {
      schema: generated('schema.gen.ts'),
      zod: generated('zod.gen.ts'),
    },
    workflow: [
      `Declare or change tables, and their annotations, in ${TABLES_FILE} with defineTables from #pikku/db.`,
      'A table marked `declareOnly: true` is one something else creates: it is typed and annotated from the declaration, and generate writes no SQL for it.',
      '`pikku db generate` writes the SQL. It adds tables, columns and indexes. Dropping a column or a table is written only with `--allowDestructive`, and each such statement is marked so `db migrate` asks again. Changing the type or constraints of a column that exists is refused with the reason.',
      '`pikku db migrate` applies it and regenerates the types.',
    ],
  }
}
