import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readJsonSafe } from './shared-checks.js'
import type { ValidateFinding } from './virtual-user-checks.js'

type DepsPkg = {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

/**
 * The Postgres driver Pikku's own services and the standalone deploy use is
 * postgres.js (`postgres`, through `kysely-postgres-js`). A project that
 * builds its pool with node-postgres (`pg`) ends up with two drivers in one
 * process, with different pool, timeout and type-parsing behaviour.
 */
export function runPostgresDriverChecks(
  packages: { path: string; pkg: DepsPkg }[]
): ValidateFinding[] {
  const findings: ValidateFinding[] = []
  for (const { path, pkg } of packages) {
    const all = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.peerDependencies,
      ...pkg.optionalDependencies,
    }
    if (!all.pg) continue
    findings.push({
      id: 'postgres-driver-node-postgres',
      severity: 'error',
      message:
        'This package depends on `pg` (node-postgres), but Pikku uses postgres.js — two Postgres drivers in one process pool and parse types differently',
      path,
      fixHint:
        'Replace `pg` with `postgres` and `kysely-postgres-js` (new Kysely({ dialect: new PostgresJSDialect({ postgres: postgres(url) }) })), or take the connection from the singleton services',
    })
  }
  return findings
}

/** The root package.json plus each workspace under packages/ and apps/. */
export async function readProjectPackages(
  root: string
): Promise<{ path: string; pkg: DepsPkg }[]> {
  const paths = [join(root, 'package.json')]
  for (const dir of ['packages', 'apps']) {
    const entries = await readdir(join(root, dir)).catch(() => [])
    for (const entry of entries) {
      paths.push(join(root, dir, entry, 'package.json'))
    }
  }
  const found: { path: string; pkg: DepsPkg }[] = []
  for (const path of paths) {
    const pkg = await readJsonSafe<DepsPkg>(path)
    if (pkg) found.push({ path, pkg })
  }
  return found
}
