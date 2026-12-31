import { normalize } from './meta-diff.js'
import { diffSchema, type SchemaChange } from './schema-diff.js'
import type { Surface, SurfaceFunction, WiringCategory } from './surface.js'

/**
 * Turn two surfaces into the release verdict and the reasons behind it.
 *
 * The three rules, in order: anything a client depended on that is gone or
 * tightened is **major**; anything new or compatibly loosened is **minor**;
 * a surface that did not move at all is **patch** — the release is internal
 * work, which is the only thing left for it to be.
 */

export type Verdict = 'major' | 'minor' | 'patch'
export type ChangeKind = 'function' | WiringCategory
export type ChangeStatus = 'added' | 'removed' | 'modified' | 'deprecated'

export interface SurfaceChange {
  kind: ChangeKind
  id: string
  status: ChangeStatus
  breaking: boolean
  /** The entry was added by the platform rather than written in the app. */
  platform: boolean
  reasons: string[]
}

export interface SurfaceChanges {
  schemaVersion: number
  generatedAt: string
  /** The `--against` value, recorded so the artifact says what it is relative to. */
  baseline: string
  verdict: Verdict
  summary: {
    breaking: number
    added: number
    removed: number
    modified: number
    deprecated: number
  }
  changes: SurfaceChange[]
}

export const CHANGES_SCHEMA_VERSION = 1

const STATUS_ORDER: Record<ChangeStatus, number> = {
  removed: 0,
  modified: 1,
  added: 2,
  deprecated: 3,
}

const describe = (change: SchemaChange, side: 'input' | 'output') =>
  `${side}${change.path ? `.${change.path}` : ''}: ${change.reason}`

/**
 * The same version of a function under another id: pinning `getUser` as
 * `getUser@v1` moves it, it does not remove it. Only the code counts.
 * `versions.pikku.json` remembers every version there ever was, whether or not
 * anything still serves it.
 */
function sameVersion(
  surface: Surface,
  { key, version }: SurfaceFunction
): string | undefined {
  return Object.keys(surface.functions).find((id) => {
    const fn = surface.functions[id]!
    return fn.key === key && fn.version === version
  })
}

const newestVersion = (
  surface: Surface,
  key: string
): [string, number] | null =>
  Object.entries(surface.functions).reduce<[string, number] | null>(
    (newest, [id, fn]) =>
      fn.key === key && fn.version > (newest?.[1] ?? 0)
        ? [id, fn.version]
        : newest,
    null
  )

/** Versions that still work, and got a newer one next to them in this release. */
function diffDeprecations(
  before: Surface,
  after: Surface,
  changes: SurfaceChange[]
): void {
  for (const [id, fn] of Object.entries(after.functions)) {
    const newest = newestVersion(after, fn.key)
    if (!newest || newest[1] <= fn.version) continue
    if (!sameVersion(before, fn)) continue
    if ((newestVersion(before, fn.key)?.[1] ?? 0) > fn.version) continue
    changes.push({
      kind: 'function',
      id,
      status: 'deprecated',
      breaking: false,
      platform: fn.platform === true,
      reasons: [`still works, replaced by ${newest[0]}`],
    })
  }
}

/** What moving a caller from one function's contract to another's means for that caller. */
function diffContract(
  before: Surface,
  after: Surface,
  previous: SurfaceFunction,
  current: SurfaceFunction
): { breaking: boolean; reasons: string[] } {
  const reasons: string[] = []
  let breaking = false

  const pairs = [
    {
      side: 'input' as const,
      before: previous.inputSchemaName,
      after: current.inputSchemaName,
    },
    {
      side: 'output' as const,
      before: previous.outputSchemaName,
      after: current.outputSchemaName,
    },
  ]

  let unresolved = false
  for (const pair of pairs) {
    const beforeSchema = pair.before ? before.schemas[pair.before] : undefined
    const afterSchema = pair.after ? after.schemas[pair.after] : undefined
    // A named schema whose body did not travel with the snapshot cannot be
    // compared; fall through to the hash so it is never silently "unchanged".
    if (
      (pair.before && beforeSchema === undefined) ||
      (pair.after && afterSchema === undefined)
    ) {
      unresolved = true
      continue
    }
    for (const change of diffSchema(beforeSchema, afterSchema, pair.side)) {
      if (change.breaking) breaking = true
      reasons.push(describe(change, pair.side))
    }
  }

  if (
    unresolved &&
    previous.contractHash !== undefined &&
    current.contractHash !== undefined &&
    previous.contractHash !== current.contractHash
  ) {
    // The contract moved but the schemas were not available to say how.
    // Treating that as compatible would be a guess in the unsafe direction.
    breaking = true
    reasons.push(
      'contract hash changed, and the schemas were not available to determine whether it is breaking'
    )
  }

  return { breaking, reasons }
}

function diffFunctions(
  before: Surface,
  after: Surface,
  changes: SurfaceChange[]
): void {
  const ids = new Set([
    ...Object.keys(before.functions),
    ...Object.keys(after.functions),
  ])

  for (const id of [...ids].sort()) {
    const previous = before.functions[id]
    const movedTo =
      previous && !after.functions[id]
        ? sameVersion(after, previous)
        : undefined
    const current = after.functions[movedTo ?? id]

    if (previous && !current) {
      changes.push({
        kind: 'function',
        id,
        status: 'removed',
        breaking: true,
        platform: previous.platform === true,
        reasons: ['function removed'],
      })
      continue
    }

    if (!previous && current) {
      const movedFrom = sameVersion(before, current)
      if (movedFrom && !after.functions[movedFrom]) continue
      const priorVersions = before.publishedVersions[current.key] ?? []
      changes.push({
        kind: 'function',
        id,
        status: 'added',
        breaking: false,
        platform: current.platform === true,
        reasons: [
          priorVersions.length > 0
            ? `new version of ${current.key} (previously v${priorVersions.join(', v')})`
            : 'function added',
        ],
      })
      continue
    }

    if (!previous || !current) continue

    const { breaking, reasons } = diffContract(before, after, previous, current)
    if (reasons.length > 0) {
      changes.push({
        kind: 'function',
        id: movedTo ?? id,
        status: 'modified',
        breaking,
        platform: current.platform === true,
        reasons,
      })
    }
  }
}

const authRequired = (meta: unknown): boolean =>
  !!meta &&
  typeof meta === 'object' &&
  (meta as { auth?: boolean }).auth === true

const isPlatform = (meta: unknown): boolean =>
  !!meta &&
  typeof meta === 'object' &&
  (meta as { platform?: boolean }).platform === true

/** Every function a wiring runs, by where in the wiring it is named. */
function wiredFunctions(
  meta: unknown,
  path = '',
  found: Record<string, string> = {}
): Record<string, string> {
  if (!meta || typeof meta !== 'object') return found
  for (const [key, value] of Object.entries(meta)) {
    if (key === 'pikkuFuncId' && typeof value === 'string') found[path] = value
    else wiredFunctions(value, `${path}/${key}`, found)
  }
  return found
}

/** The wiring with each function named by key and version, so pinning one is no change. */
const withStableIds = (meta: unknown, surface: Surface): string =>
  JSON.stringify(normalize(meta), (key, value) => {
    const fn = key === 'pikkuFuncId' ? surface.functions[value] : undefined
    return fn ? `${fn.key}@v${fn.version}` : value
  })

/** Why callers of a wiring that now runs another function would break. */
function brokenCallers(
  before: Surface,
  after: Surface,
  previous: unknown,
  current: unknown
): string[] {
  const now = wiredFunctions(current)
  return Object.entries(wiredFunctions(previous)).flatMap(([path, id]) => {
    const nextId = now[path]
    const from = before.functions[id]
    const to = nextId ? after.functions[nextId] : undefined
    if (!from || !to) return []
    if (from.key === to.key && from.version === to.version) return []
    const { breaking, reasons } = diffContract(before, after, from, to)
    return breaking ? [`now runs ${nextId}: ${reasons.join(', ')}`] : []
  })
}

function diffWirings(
  before: Surface,
  after: Surface,
  changes: SurfaceChange[]
): void {
  const categories = new Set<WiringCategory>([
    ...(Object.keys(before.wirings) as WiringCategory[]),
    ...(Object.keys(after.wirings) as WiringCategory[]),
  ])

  for (const category of [...categories].sort()) {
    const previous = before.wirings[category] ?? {}
    const current = after.wirings[category] ?? {}
    const ids = new Set([...Object.keys(previous), ...Object.keys(current)])

    for (const id of [...ids].sort()) {
      const inBefore = id in previous
      const inAfter = id in current

      if (inBefore && !inAfter) {
        changes.push({
          kind: category,
          id,
          status: 'removed',
          breaking: true,
          platform: isPlatform(previous[id]),
          reasons: [`${category} wiring removed`],
        })
      } else if (!inBefore && inAfter) {
        changes.push({
          kind: category,
          id,
          status: 'added',
          breaking: false,
          platform: isPlatform(current[id]),
          reasons: [`${category} wiring added`],
        })
      } else if (
        withStableIds(previous[id], before) !==
        withStableIds(current[id], after)
      ) {
        // Existing callers are shut out by a session they did not need before,
        // or by a function whose contract they do not meet.
        const closed = !authRequired(previous[id]) && authRequired(current[id])
        const broken = brokenCallers(before, after, previous[id], current[id])
        changes.push({
          kind: category,
          id,
          status: 'modified',
          breaking: closed || broken.length > 0,
          platform: isPlatform(current[id]),
          reasons: [
            ...(closed
              ? [`${category} wiring now requires authentication`]
              : broken.length > 0
                ? []
                : [`${category} wiring changed`]),
            ...broken,
          ],
        })
      }
    }
  }
}

export function computeSurfaceDiff(
  before: Surface,
  after: Surface,
  baseline: string
): SurfaceChanges {
  const changes: SurfaceChange[] = []
  diffFunctions(before, after, changes)
  diffDeprecations(before, after, changes)
  diffWirings(before, after, changes)

  changes.sort(
    (a, b) =>
      Number(b.breaking) - Number(a.breaking) ||
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      a.kind.localeCompare(b.kind) ||
      a.id.localeCompare(b.id)
  )

  const summary = {
    breaking: changes.filter((c) => c.breaking).length,
    added: changes.filter((c) => c.status === 'added').length,
    removed: changes.filter((c) => c.status === 'removed').length,
    modified: changes.filter((c) => c.status === 'modified').length,
    deprecated: changes.filter((c) => c.status === 'deprecated').length,
  }

  const verdict: Verdict =
    summary.breaking > 0 ? 'major' : changes.length > 0 ? 'minor' : 'patch'

  return {
    schemaVersion: CHANGES_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    baseline,
    verdict,
    summary,
    changes,
  }
}
