import { readFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { splitStatements, stripSqlComments } from '@pikku/migrator-sql'
import type { PikkuCLIInput } from '../../../types/config.js'
import { findSourceFiles } from '../../utils/find-source-files.js'
import { isGeneratedMigration } from './migration-provenance.js'

type Options = Pick<PikkuCLIInput, 'addon' | 'ignoreFiles'>

// Only recognise specific gaps in defineTables. In particular, a WHERE
// expression on an ordinary column index is already supported.
const identifier = /(?:"(?:[^"]|"")+"|[a-z_][\w$]*)/i.source
const indexKeys = new RegExp(
  '^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?' +
    '(?:IF\\s+NOT\\s+EXISTS\\s+)?' +
    `(?:${identifier}\\s+)?ON\\s+(?:ONLY\\s+)?${identifier}(?:\\s*\\.\\s*${identifier})?\\s*` +
    '(?:USING\\s+(\\w+)\\s*)?\\(\\s*(.*)$',
  'is'
)
const expressionKey = new RegExp(
  `^(?:${identifier}(?:\\s+(?:COLLATE\\s+${identifier}|\\w+))*\\s*,\\s*)*(?:${identifier}\\s*)?\\(`,
  'i'
)

function needsSql(statement: string): boolean {
  if (
    /^CREATE\s+(?:EXTENSION|(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW)\s+/i.test(
      statement
    )
  )
    return true
  const match = indexKeys.exec(statement)
  if (!match) return false
  const [, method, keys] = match
  return (
    /^(gin|gist|spgist|brin|hash)$/i.test(method ?? '') ||
    expressionKey.test(keys!)
  )
}

export async function checkAddonSql(
  rootDir: string,
  { addon, ignoreFiles }: Options,
  files?: string[]
): Promise<void> {
  if (!addon) return
  const allowed = typeof addon === 'object' && addon.allowSql === true
  const paths =
    files ??
    (await findSourceFiles(
      rootDir,
      ['.'],
      ignoreFiles ?? [],
      '**/*.[sS][qQ][lL]'
    ))
  for (const path of paths) {
    if (!/\.sql$/i.test(path)) continue
    const name = relative(rootDir, path)
    const sql = await readFile(path, 'utf8')
    if (isGeneratedMigration(name, sql)) continue
    const guidance =
      'Declare addon tables, constraints and column indexes with defineTables in db/tables.ts.'
    if (!allowed) {
      throw new Error(
        `${name}: addons cannot ship SQL by default. ${guidance} Set addon.allowSql to true only for SQL that cannot be declared there.`
      )
    }
    for (const [index, raw] of splitStatements(sql).entries()) {
      const statement = stripSqlComments(raw).trim()
      if (!statement || statement === ';') continue
      if (!needsSql(statement)) {
        throw new Error(
          `${name} (statement ${index + 1}): ${guidance} addon.allowSql permits only extensions, views, expression indexes and non-B-tree indexes.`
        )
      }
    }
  }
}
