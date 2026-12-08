import type { DatabaseDialect } from '../../utils/database-dialect.js'
import { mysqlCollectionStamp } from './mysql/collection-stamp.js'

/**
 * The expression a generated collection write stamps its created and updated
 * dates with. The engines that store a date as ISO 8601 text, or parse it, take
 * the application's clock; each engine that needs more owns it in `db/<dialect>`.
 */
export const collectionStampSource = (dialect?: DatabaseDialect): string =>
  dialect === 'mysql' ? mysqlCollectionStamp : 'new Date().toISOString()'
