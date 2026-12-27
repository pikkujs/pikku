import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pikkuSessionlessFunc } from '#pikku/function'
import type {
  SecurityAuditIssue,
  SecurityAuditReport,
  SecurityAuditUpdate,
  SecurityDependencyType,
} from '@pikku/core/types'

// `pikku audit` — dependency security audit. Security advisories are always
// reported; `--outdated` additionally reports available dependency updates.
// The normalised result is written to `.pikku/audit.json` so it rides the same
// meta pipeline as every other generated artifact (uploaded on deploy, read by
// the console). Bun is fully supported; other package managers are detected but
// stubbed with a `note` until their audit/outdated shapes are normalised.

export type AuditInput = {
  outdated?: boolean
  /** Fail on an advisory at this severity or worse. */
  failOn?: string
  /** A previous audit.json: only advisories it does not list can fail. */
  baseline?: string
}

const SCHEMA_VERSION = 1
const SEVERITY_ORDER = ['critical', 'high', 'moderate', 'low', 'info'] as const
type Severity = (typeof SEVERITY_ORDER)[number]
type PackageManager = 'bun' | 'npm' | 'yarn' | 'pnpm' | 'unknown'

// Artifact shape (SecurityAuditReport / …Issue / …Update) is the canonical type
// from @pikku/core — imported above. `Severity`/`PackageManager` below are local
// runtime-helper aliases, not a second copy of the artifact.

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '')

// Walk up from startDir to the nearest workspace root — the dir whose lockfile
// the package manager audits. Falls back to startDir.
export function findProjectRoot(startDir: string): {
  root: string
  pm: PackageManager
} {
  let dir = startDir
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb')))
      return { root: dir, pm: 'bun' }
    if (existsSync(join(dir, 'pnpm-lock.yaml')))
      return { root: dir, pm: 'pnpm' }
    if (existsSync(join(dir, 'yarn.lock'))) return { root: dir, pm: 'yarn' }
    if (existsSync(join(dir, 'package-lock.json')))
      return { root: dir, pm: 'npm' }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return { root: startDir, pm: 'unknown' }
}

function runBun(args: string[], cwd: string): string {
  const res = spawnSync('bun', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120_000,
    // eslint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
    env: { ...process.env, NO_COLOR: '1' },
  })
  // A launch failure (bun missing, timeout, maxBuffer exceeded) or a non-zero
  // exit with *no* output means the audit never produced data — surface it so a
  // failed run can't masquerade as "0 advisories". (bun audit exits non-zero
  // WHEN it finds advisories, but still writes the payload to stdout, so a
  // non-zero exit *with* stdout is fine.)
  if (res.error || (res.status !== 0 && !res.stdout)) {
    throw new Error(
      `bun ${args.join(' ')} failed: ${res.error?.message ?? res.stderr ?? `exit ${res.status}`}`
    )
  }
  return res.stdout || ''
}

function normaliseSeverity(sev: unknown): Severity {
  const s = String(sev ?? '').toLowerCase()
  return (SEVERITY_ORDER as readonly string[]).includes(s)
    ? (s as Severity)
    : 'info'
}

const assertAdvisory = (pkg: string, advisory: any) => {
  const severity = String(advisory?.severity ?? '').toLowerCase()
  if (!(SEVERITY_ORDER as readonly string[]).includes(severity)) {
    throw new Error(`unreadable bun audit output: ${pkg} has no known severity`)
  }
}

// bun audit --json → { "<pkg>": [ { id, url, title, severity, vulnerable_versions, cwe[], cvss:{score} } ] }
// `strict` is for a gate, where output that cannot be read must not pass for
// "no advisories": a clean run prints `{}`, so anything else throws.
export function parseBunAudit(
  raw: string,
  { strict = false }: { strict?: boolean } = {}
): SecurityAuditIssue[] {
  const issues: SecurityAuditIssue[] = []
  let obj: Record<string, any>
  try {
    const start = raw.indexOf('{')
    if (strict && start < 0) throw new Error('no JSON in its output')
    obj = start >= 0 ? JSON.parse(raw.slice(start)) : {}
  } catch (error) {
    if (strict) {
      throw new Error(
        `unreadable bun audit output: ${error instanceof Error ? error.message : String(error)}`
      )
    }
    return issues
  }
  const map =
    obj && typeof obj.advisories === 'object' && obj.advisories
      ? obj.advisories
      : obj
  if (!map || typeof map !== 'object') return issues
  for (const [pkg, list] of Object.entries(map)) {
    const advisories = Array.isArray(list) ? list : [list]
    for (const a of advisories as any[]) {
      if (strict) assertAdvisory(pkg, a)
      if (!a || typeof a !== 'object') continue
      issues.push({
        package: a.module_name || a.name || pkg,
        severity: normaliseSeverity(a.severity),
        title: String(a.title || a.overview || 'Vulnerability').slice(0, 300),
        advisoryId: a.id != null ? String(a.id) : a.github_advisory_id || '',
        url: a.url || a.advisory || '',
        vulnerableVersions: a.vulnerable_versions || a.vulnerableVersions || '',
        cwe: Array.isArray(a.cwe) ? a.cwe : a.cwe ? [String(a.cwe)] : [],
        cvssScore:
          a.cvss && typeof a.cvss.score === 'number' && a.cvss.score > 0
            ? a.cvss.score
            : null,
        recommendedVersion: null,
      })
    }
  }
  return issues
}

export function semverLevel(
  current: string,
  latest: string
): SecurityAuditUpdate['level'] {
  const c = String(current)
    .replace(/^[^\d]*/, '')
    .split('.')
    .map((n) => parseInt(n, 10))
  const l = String(latest)
    .replace(/^[^\d]*/, '')
    .split('.')
    .map((n) => parseInt(n, 10))
  if (Number.isNaN(c[0]) || Number.isNaN(l[0])) return 'unknown'
  // Compare component by component, stopping at the first that differs. Testing
  // each component independently would read 2.0.0 → 1.9.9 as a "minor" bump,
  // and the console offers `patch`/`minor` as the safe one-click update.
  const pairs: Array<[number, SecurityAuditUpdate['level']]> = [
    [0, 'major'],
    [1, 'minor'],
    [2, 'patch'],
  ]
  for (const [i, level] of pairs) {
    const from = c[i] || 0
    const to = l[i] || 0
    if (to !== from) return to > from ? level : 'unknown'
  }
  return 'unknown'
}

// bun outdated has no --json; it prints a table: | Package | Current | Update | Latest |
// Under `--filter` it appends a fifth Workspace column, so both widths are read.
// Latest sits at index 3 either way.
export function parseBunOutdated(raw: string): SecurityAuditUpdate[] {
  const updates: SecurityAuditUpdate[] = []
  const seen = new Set<string>()
  for (const line of stripAnsi(raw).split('\n')) {
    if (!line.includes('|')) continue
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter((c) => c.length > 0)
    if (cells.length !== 4 && cells.length !== 5) continue
    const [cell, current, , latest] = cells
    if (cell === 'Package' || /^-+$/.test(cell)) continue
    // bun annotates the section a dependency comes from — `lodash (dev)`. The
    // name is the key everything downstream joins on (package.json bumps, the
    // advisory → update join), so the annotation cannot travel with it.
    const pkg = cell.replace(/\s+\((?:dev|peer|optional)\)$/, '')
    if (!/^\d/.test(current) || !/^\d/.test(latest)) continue
    if (seen.has(pkg)) continue
    seen.add(pkg)
    updates.push({
      package: pkg,
      current,
      latest,
      level: semverLevel(current, latest),
    })
  }
  return updates
}

const BUILD_TOOLS = new Set([
  'vite',
  'esbuild',
  'rollup',
  'typescript',
  '@babel/core',
  '@tanstack/start-plugin-core',
  '@tanstack/router-plugin',
  '@pikku/cli',
])

type BunLock = {
  workspaces?: Record<string, Record<string, Record<string, string>>>
  packages?: Record<string, unknown[]>
}

/** Packages reachable from any workspace's runtime dependencies, not descending into build tools or peers. */
export function prodPackages(lockRaw: string): Set<string> {
  const lock: BunLock = JSON.parse(lockRaw.replace(/,(\s*[}\]])/g, '$1'))
  const children = new Map<string, Set<string>>()
  for (const entry of Object.values(lock.packages ?? {})) {
    const id = String(entry[0])
    const name = id.slice(0, id.lastIndexOf('@'))
    const meta = (entry.find(
      (x) => x && typeof x === 'object' && !Array.isArray(x)
    ) ?? {}) as Record<string, Record<string, string>>
    const set = children.get(name) ?? new Set<string>()
    for (const dep of Object.keys({
      ...meta.dependencies,
      ...meta.optionalDependencies,
    }))
      set.add(dep)
    children.set(name, set)
  }
  const stack = Object.values(lock.workspaces ?? {}).flatMap((w) =>
    Object.keys({
      ...w.dependencies,
      ...w.optionalDependencies,
      ...w.peerDependencies,
    })
  )
  const seen = new Set<string>()
  while (stack.length) {
    const name = stack.pop()!
    if (seen.has(name) || BUILD_TOOLS.has(name)) continue
    seen.add(name)
    children.get(name)?.forEach((c) => stack.push(c))
  }
  return seen
}

function dependencyTyper(
  root: string
): ((pkg: string) => SecurityDependencyType) | null {
  try {
    const prod = prodPackages(readFileSync(join(root, 'bun.lock'), 'utf8'))
    return (pkg) => (prod.has(pkg) ? 'prod' : 'dev')
  } catch {
    return null
  }
}

export function summarise(
  tool: PackageManager,
  issues: SecurityAuditIssue[],
  updates: SecurityAuditUpdate[],
  note?: string
): SecurityAuditReport {
  issues.sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
  )
  const count = <T>(arr: T[], key: keyof T, val: unknown) =>
    arr.filter((x) => x[key] === val).length
  return {
    schemaVersion: SCHEMA_VERSION,
    tool,
    generatedAt: new Date().toISOString(),
    ...(note ? { note } : {}),
    issues,
    updates,
    summary: {
      totalIssues: issues.length,
      critical: count(issues, 'severity', 'critical'),
      high: count(issues, 'severity', 'high'),
      moderate: count(issues, 'severity', 'moderate'),
      low: count(issues, 'severity', 'low'),
      totalUpdates: updates.length,
      major: count(updates, 'level', 'major'),
      minor: count(updates, 'level', 'minor'),
      patch: count(updates, 'level', 'patch'),
    },
  }
}

const advisoryKey = (issue: { package: string; advisoryId: string }) =>
  `${issue.package}@${issue.advisoryId}`

/**
 * The advisories in `report` that block: at or above `failOn` and, when there
 * is a baseline, not already in it. One with no id cannot be matched to a
 * baseline entry, so it always counts as new.
 */
export function blockingAdvisories(
  report: SecurityAuditReport,
  failOn: Severity,
  baseline?: Set<string>
): SecurityAuditIssue[] {
  const threshold = SEVERITY_ORDER.indexOf(failOn)
  return report.issues.filter(
    (issue) =>
      SEVERITY_ORDER.indexOf(issue.severity) <= threshold &&
      !(issue.advisoryId && baseline?.has(advisoryKey(issue)))
  )
}

export function readAuditBaseline(file: string): Set<string> {
  let report: Partial<SecurityAuditReport>
  try {
    report = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(
      `Audit baseline ${file} could not be read: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (!Array.isArray(report?.issues)) {
    throw new Error(`Audit baseline ${file} is not an audit.json report`)
  }
  return new Set(report.issues.map(advisoryKey))
}

const assertSeverity = (severity: string): Severity => {
  if (!(SEVERITY_ORDER as readonly string[]).includes(severity)) {
    throw new Error(
      `--fail-on must be one of ${SEVERITY_ORDER.join(', ')}, got "${severity}"`
    )
  }
  return severity as Severity
}

export const pikkuAudit = pikkuSessionlessFunc<AuditInput, void>({
  func: async ({ logger, config }, input) => {
    const includeOutdated = input?.outdated === true
    const failOn = input?.failOn ? assertSeverity(input.failOn) : undefined
    if (input?.baseline && !failOn) {
      throw new Error('--baseline only means something with --fail-on')
    }
    // Read first: the baseline may be the very file this run replaces.
    const baseline = input?.baseline
      ? readAuditBaseline(input.baseline)
      : undefined
    const { root, pm } = findProjectRoot(config.rootDir)

    let report: SecurityAuditReport
    if (pm === 'bun') {
      try {
        const issues = parseBunAudit(runBun(['audit', '--json'], root), {
          strict: !!failOn,
        })
        const updates = includeOutdated
          ? parseBunOutdated(runBun(['outdated', '--filter', '*'], root))
          : []
        const latestByPkg = new Map(updates.map((u) => [u.package, u.latest]))
        for (const i of issues)
          i.recommendedVersion = latestByPkg.get(i.package) ?? null
        const typeOf = dependencyTyper(root)
        if (typeOf)
          for (const x of [...issues, ...updates])
            x.dependencyType = typeOf(x.package)
        report = summarise('bun', issues, updates)
      } catch (e) {
        // A failed run must NOT read as clean — emit a note so the UI shows
        // "audit not run" instead of a reassuring "no vulnerabilities".
        report = summarise(
          'bun',
          [],
          [],
          `Security audit could not run: ${e instanceof Error ? e.message : String(e)}`
        )
      }
    } else {
      report = summarise(
        pm,
        [],
        [],
        `Security audit is not yet supported for the '${pm}' package manager — only bun is implemented.`
      )
    }

    const blocking = failOn ? blockingAdvisories(report, failOn, baseline) : []
    const failed = !!failOn && (!!report.note || blocking.length > 0)

    // A failed gate leaves audit.json alone: it is the baseline for the next run.
    const outFile = join(
      config.outDir,
      failed ? 'audit.failed.json' : 'audit.json'
    )
    mkdirSync(dirname(outFile), { recursive: true })
    writeFileSync(outFile, JSON.stringify(report, null, 2))

    const { summary } = report
    const devIssues = report.issues.filter(
      (i) => i.dependencyType === 'dev'
    ).length
    if (report.note) {
      logger.info(`pikku audit — ${report.note}`)
    } else {
      logger.info(
        `pikku audit — ${summary.totalIssues} advisory(ies)` +
          ` (${summary.critical} critical, ${summary.high} high, ${summary.moderate} moderate, ${summary.low} low` +
          `${devIssues ? `; ${devIssues} dev-only` : ''})` +
          (includeOutdated
            ? `, ${summary.totalUpdates} available update(s)`
            : '')
      )
    }
    logger.info(`  → ${outFile}`)

    if (!failed) return
    process.exitCode = 1
    if (report.note) {
      logger.error(`pikku audit failed: no report to judge. ${report.note}`)
      return
    }
    logger.error(
      `pikku audit failed: ${blocking.length} advisory(ies) at ${failOn} or above${baseline ? ' not in the baseline' : ''}`
    )
    for (const issue of blocking) {
      logger.error(`  ${issue.severity} ${advisoryKey(issue)}: ${issue.title}`)
    }
  },
})
