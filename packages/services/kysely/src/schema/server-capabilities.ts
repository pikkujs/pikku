/** The oldest MySQL that enforces a `CHECK`; before it the clause is parsed and ignored. */
export const MYSQL_MIN_CHECK_VERSION = '8.0.16'

/**
 * What a MySQL-protocol server's `version()` string says about `CHECK`:
 * `'mariadb'` for a server this does not support, `'too-old'` for a MySQL that
 * parses a `CHECK` and ignores it, otherwise `'ok'`. `8.0.36` and
 * `8.0.36-0ubuntu1` and Aurora MySQL 3's `8.0.mysql_aurora.3.04.0` are understood.
 */
export function mysqlCheckSupport(
  version: string
): 'ok' | 'too-old' | 'mariadb' {
  if (/mariadb/i.test(version)) return 'mariadb'
  // Aurora MySQL 3 reports `8.0.mysql_aurora.3.04.0`: the engine is MySQL 8.0.23+
  // compatible (its first release, 3.01.0, is 8.0.23), so it enforces CHECK.
  // Aurora 2 is 5.7-compatible and reports `5.7.mysql_aurora.2.x`.
  const aurora = /^8\.0\.mysql_aurora\.(\d+)\.\d+\.\d+/.exec(version)
  if (aurora) return Number(aurora[1]) >= 3 ? 'ok' : 'too-old'
  const found = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (!found) return 'too-old'
  const [a, b, c] = found.slice(1).map(Number) as [number, number, number]
  const [x, y, z] = MYSQL_MIN_CHECK_VERSION.split('.').map(Number) as [
    number,
    number,
    number,
  ]
  const enforces = a !== x ? a > x : b !== y ? b > y : c >= z
  return enforces ? 'ok' : 'too-old'
}

export function postgresVirtualColumnProblem(
  versionNumber: string
): string | undefined {
  if (!(Number(versionNumber) >= 180000))
    return 'Virtual computed columns require PostgreSQL 18 or later. Use stored: true on older servers.'
}
