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

const CODE_EXTENSIONS = new Set([
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
])

/**
 * A project whose `#pikku/*` points into `./dist/` (a shipped package such as
 * the CLI) builds its own generated code: `#pikku` there names build output,
 * so a relative path to the source `.pikku` is the intended reference.
 */
const mapsPikkuIntoDist = async (dir: string): Promise<boolean> => {
  const pkg = await readJsonSafe<{ imports?: Record<string, unknown> }>(
    join(dir, 'package.json')
  )
  return ['#pikku/*', '#pikku/*.js'].some((key) =>
    JSON.stringify(pkg?.imports?.[key] ?? '').includes('./dist/')
  )
}

/**
 * A relative specifier with a `.pikku` path segment reaches into the generated
 * tree by file location. `.pikku` is git-ignored, so it resolves in a worktree
 * that has generated and fails on a clean checkout. Returns the `#pikku/...`
 * specifier that names the same file, or undefined for any other specifier.
 */
const relativePikkuLeaf = (specifier: string): string | undefined => {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return
  const segments = specifier.split('/')
  const at = segments.indexOf('.pikku')
  if (at === -1) return
  // `#pikku/*` can only name a code leaf, so a data file (`.json`) has no
  // import specifier to swap to.
  const extension = /\.[^./]+$/.exec(segments.at(-1)!)?.[0]
  if (extension && !CODE_EXTENSIONS.has(extension)) return
  // The bootstrap is a side-effect import by file location: the `new-addon`
  // scaffold emits it, and bootstrap code sits outside the `#pikku` contract.
  if (/^pikku-bootstrap\.gen\.[jt]s$/.test(segments.at(-1)!)) return
  return ['#pikku', ...segments.slice(at + 1)].join('/')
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
      const leaf = checkRelative ? relativePikkuLeaf(specifier) : undefined
      if (leaf) {
        findings.push({
          id: 'pikku-relative-import',
          severity: 'error',
          message: `${relative(dir, file)} imports '${specifier}' by relative path — .pikku is generated and git-ignored, so it resolves only where codegen has already run and fails on a clean checkout; import it as '${leaf}' instead`,
          path: file,
          fixHint: `Replace '${specifier}' with '${leaf}'`,
        })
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
