import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { readModuleSpecifiersOf } from '../../inspector-helpers.js'
import { collectAppSources } from './app-sources.js'
import { readJsonSafe } from './shared-checks.js'
import type { ValidateFinding } from './virtual-user-checks.js'

/**
 * The specifiers that reach the retired re-export hub: the bare namespace, and
 * the hub as a deep file. Every other `#pikku/*` is a leaf or a generated
 * client and resolves to exactly what it names.
 */
const isBarrel = (specifier: string) =>
  specifier === '#pikku' || /^#pikku\/pikku-types\.gen(\.js)?$/.test(specifier)

type ImportsMap = Record<string, unknown>

/** Every string a package.json `imports` value can resolve to, conditions included. */
const targetsOf = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(targetsOf)
      : value && typeof value === 'object'
        ? Object.values(value).flatMap(targetsOf)
        : []

/**
 * A project whose `#pikku/*` points into `./dist/` (a shipped package such as
 * the CLI) builds its own generated code: `#pikku` there names build output,
 * so a relative path to the source `.pikku` is the intended reference. Every
 * target must be build output: one condition that reaches source keeps the rule on.
 */
const mapsPikkuIntoDist = async (dir: string): Promise<boolean> => {
  let imports: ImportsMap | undefined
  try {
    imports = (
      await readJsonSafe<{ imports?: ImportsMap }>(join(dir, 'package.json'))
    )?.imports
  } catch {
    return false
  }
  return ['#pikku/*', '#pikku/*.js'].some((key) => {
    const targets = targetsOf(imports?.[key])
    return targets.length > 0 && targets.every((t) => t.startsWith('./dist/'))
  })
}

type RelativePikkuImport = {
  /** The `#pikku/...` specifier that names the same file, when one exists. */
  leaf?: string
  /** The path reaches the `.pikku` of another package, not the importer's own. */
  foreign: boolean
  /** The leaf is the retired re-export hub. */
  hub: boolean
}

/**
 * A relative specifier with a `.pikku` path segment reaches into the generated
 * tree by file location. `.pikku` is git-ignored, so it resolves in a worktree
 * that has generated and fails on a clean checkout. Returns undefined for any
 * other specifier.
 */
const relativePikkuImport = (
  specifier: string
): RelativePikkuImport | undefined => {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return
  const segments = specifier.replace(/[?#].*$/, '').split('/')
  const at = segments.indexOf('.pikku')
  if (at === -1) return
  const last = segments.at(-1)!
  // `#pikku/*` can only name a code leaf, so a data file has no specifier to
  // swap to. Every other ending, extensionless or `.gen`, is a code leaf.
  if (last.endsWith('.json')) return
  // The bootstrap is a side-effect import by file location: the `new-addon`
  // scaffold emits it, and bootstrap code sits outside the `#pikku` contract.
  if (/^pikku-bootstrap\.gen\.[jt]s$/.test(last)) return
  const rest = segments.slice(at + 1).filter(Boolean)
  const foreign = !segments.slice(0, at).every((s) => s === '.' || s === '..')
  const leaf = rest.length > 0 ? ['#pikku', ...rest].join('/') : undefined
  return { leaf, foreign, hub: !!leaf && isBarrel(leaf) }
}

const relativeImportFinding = (
  file: string,
  shown: string,
  specifier: string,
  { leaf, foreign, hub }: RelativePikkuImport
): ValidateFinding => {
  const base = `${shown} imports '${specifier}' by relative path — .pikku is generated and git-ignored, so it resolves only where codegen has already run and fails on a clean checkout`
  let message: string
  let fixHint: string
  if (foreign) {
    message = `${base}; it reaches another package's generated folder, which '#pikku' does not name`
    fixHint =
      "Import it through that package's own export (its package.json exports or its published SDK), not a '#pikku' leaf"
  } else if (hub) {
    message = `${base}; '${leaf}' is the retired re-export hub`
    fixHint =
      "Import from the wiring leaf the name belongs to — '#pikku/function', '#pikku/http', '#pikku/workflow'"
  } else if (!leaf) {
    message = `${base}; import the leaf you need through '#pikku/...' instead`
    fixHint = `Replace '${specifier}' with the matching '#pikku/<leaf>' specifier`
  } else if (/\.[jt]sx?$|\.[mc][jt]s$/.test(leaf)) {
    message = `${base}; import it as '${leaf}' instead`
    fixHint = `Replace '${specifier}' with '${leaf}'`
  } else {
    message = `${base}; import it through the matching '#pikku' leaf, '${leaf}' (a directory leaf resolves to its index) instead`
    fixHint = `Replace '${specifier}' with the matching '#pikku' leaf, '${leaf}' (a directory leaf resolves to its index)`
  }
  return {
    id: 'pikku-relative-import',
    severity: 'error',
    message,
    path: file,
    fixHint,
  }
}

/**
 * `#pikku` is the app tier's only door onto Pikku, and it is a namespace rather
 * than a module: `#pikku/http`, `#pikku/workflow`, one subpath per wiring.
 *
 * The bare specifier used to resolve to a hub that re-exported every wiring
 * leaf with `export *`, undoing the split the leaves exist for. Neither
 * consumer could drop the result again: bundlers keep `export *` chains unless
 * the package declares `sideEffects`, and Node and tsx do not tree-shake at
 * all — so an app with no queues still executed `@pikku/core/queue` at boot.
 */
export const runPikkuBarrelChecks = async (
  dir: string
): Promise<ValidateFinding[]> => {
  const findings: ValidateFinding[] = []

  const sources: { fileName: string; content: string }[] = []
  for (const fileName of await collectAppSources(dir)) {
    const content = await readFile(fileName, 'utf8')
    if (content.includes('#pikku') || content.includes('.pikku'))
      sources.push({ fileName, content })
  }
  const specifiersOf = readModuleSpecifiersOf(sources)
  const checkRelative = !(await mapsPikkuIntoDist(dir))
  for (const [index, { fileName: file }] of sources.entries()) {
    for (const specifier of specifiersOf[index]!) {
      const reached = checkRelative ? relativePikkuImport(specifier) : undefined
      if (reached) {
        findings.push(
          relativeImportFinding(file, relative(dir, file), specifier, reached)
        )
        continue
      }
      if (!isBarrel(specifier)) continue
      findings.push({
        id: 'pikku-barrel-import',
        severity: 'error',
        message: `${relative(dir, file)} imports '${specifier}' — the app tier reaches Pikku through one subpath per wiring, and a barrel pulls every wiring's core dependencies into the module graph`,
        path: file,
        fixHint:
          "Import from the leaf the name belongs to — '#pikku/function' for pikkuFunc, '#pikku/http' for wireHTTP, '#pikku/workflow' for workflow wiring",
      })
    }
  }

  return findings
}
