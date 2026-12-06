import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { readModuleSpecifiersOf } from '../../inspector-helpers.js'
import { collectAppSources } from './app-sources.js'
import { readJsonSafe } from './shared-checks.js'
import type {
  ValidateFinding,
  ValidateSeverity,
} from './virtual-user-checks.js'

/**
 * The core subpaths an app is meant to name.
 *
 * It holds concrete service implementations and the interfaces they satisfy —
 * `LocalSecretService`, `ConsoleLogger`, `JWTService`, `EmailService`. Picking
 * one of those is the same act as picking a package, and routing a choice
 * through a generated barrel would hide that it was a choice. Bootstrap code is
 * already outside the `#pikku` contract; it is where `process.env` is allowed
 * too.
 *
 * `db/collections.ts` names `@pikku/core/collections`: the CLI loads that file to generate from
 * it, before there is a leaf to name. `db/tables.ts` is loaded the same way by
 * `pikku db generate` and codegen, and `@pikku/core/db` also holds the column
 * annotation types (`ColumnAnnotation`, `TableAnnotations`) an app imports —
 * `defineTables` and those types have no `#pikku` leaf.
 */
const ALLOWED_SUBPATHS = [
  '@pikku/core/services',
  '@pikku/core/collections',
  '@pikku/core/db',
]

const isAllowed = (specifier: string) =>
  ALLOWED_SUBPATHS.some(
    (allowed) => specifier === allowed || specifier.startsWith(`${allowed}/`)
  )

/**
 * `@pikku/test/scenario` is the scenario runtime, and `#pikku/scenarios` is its
 * typed face, so it is held to the same rule as the core subpaths it replaced.
 */
const isCoreImport = (specifier: string) =>
  specifier === '@pikku/core' ||
  specifier.startsWith('@pikku/core/') ||
  specifier === '@pikku/test/scenario'

/**
 * Which generated leaf carries the app-facing half of each core subpath.
 *
 * The leaf names are the ones `pikku all` writes an `index.ts` for, so a
 * suggestion here is a specifier the project can actually resolve. Subpaths
 * absent from this map are still reported — an app has no business naming them
 * either — but with no leaf to point at, because there is none: the name is
 * ecosystem surface an app reached for, or a gap in what the generator emits.
 */
const LEAF_FOR_SUBPATH = new Map<string, string>([
  ['@pikku/core/addon', 'addon'],
  ['@pikku/core/agent', 'agent'],
  ['@pikku/core/agent-scorer', 'agent'],
  ['@pikku/core/analytics', 'analytics'],
  ['@pikku/core/channel', 'channel'],
  ['@pikku/core/cli', 'cli'],
  ['@pikku/core/credential', 'credentials'],
  ['@pikku/core/keypair', 'keypairs'],
  ['@pikku/core/errors', 'error'],
  ['@pikku/core/flag', 'scopes'],
  ['@pikku/core/function', 'function'],
  ['@pikku/core/gateway', 'gateway'],
  ['@pikku/core/http', 'http'],
  ['@pikku/core/mcp', 'mcp'],
  ['@pikku/core/middleware', 'middleware'],
  ['@pikku/core/queue', 'queue'],
  ['@pikku/core/role', 'scopes'],
  ['@pikku/core/scheduler', 'scheduler'],
  ['@pikku/core/scope', 'scopes'],
  ['@pikku/core/secret', 'secrets'],
  ['@pikku/core/trigger', 'trigger'],
  ['@pikku/core/variable', 'variables'],
  ['@pikku/core/workflow', 'workflow'],
  ['@pikku/core/workflow/types', 'workflow'],
])

/** The subpaths whose app-facing half lives behind the scenario entry. */
const SCENARIO_SUBPATHS = new Set([
  '@pikku/core/virtual-user',
  '@pikku/test/scenario',
])

type PackageManifest = { imports?: Record<string, unknown> }

/**
 * The scenario surface is the one leaf a project can name two ways: the
 * generated directory is `scenarios`, and a project may also map
 * `#pikku/scenario` straight at the types file. Reading the project's own
 * `imports` map means the suggestion is a specifier that resolves in *this*
 * project rather than the one the docs happen to use.
 */
const scenarioAlias = async (dir: string): Promise<string> => {
  const pkg = await readJsonSafe<PackageManifest>(join(dir, 'package.json'))
  return pkg?.imports && '#pikku/scenario' in pkg.imports
    ? '#pikku/scenario'
    : '#pikku/scenarios'
}

const severityFor = (
  pikkuConfig: { lint?: unknown } | null
): ValidateSeverity | 'off' => {
  const lint = pikkuConfig?.lint as { coreImport?: unknown } | undefined
  const configured = lint?.coreImport
  return configured === 'off' ||
    configured === 'error' ||
    configured === 'warn' ||
    configured === 'info'
    ? configured
    : 'error'
}

/**
 * `#pikku` is the app developer's public API; `@pikku/core` is the ecosystem's.
 *
 * The alias is generated against this project's own functions, virtual users and
 * scopes, so the name it hands over arrives already typed —
 * `wireQueueWorker` from `#pikku/queue` takes `QueueWiring<In, Out>` where the
 * core export takes `any`. Reaching past the alias into core is reaching for
 * the untyped copy of the same name, and it pins a subpath the app was never
 * promised: what core exports moves when the runtime needs it to, while the
 * alias is what the CLI keeps stable.
 */
export const runCoreImportChecks = async (
  dir: string
): Promise<ValidateFinding[]> => {
  const pikkuConfig = await readJsonSafe<{ lint?: unknown; addon?: unknown }>(
    join(dir, 'pikku.config.json')
  )
  const severity = severityFor(pikkuConfig)
  if (severity === 'off') return []
  // An addon's generated tree roots one level down (see pikku-cli-config.ts).
  const leafPrefix = pikkuConfig?.addon ? '#pikku/addon/' : '#pikku/'

  const findings: ValidateFinding[] = []
  let scenarioEntry: string | undefined

  const sources: { fileName: string; content: string }[] = []
  for (const fileName of await collectAppSources(dir)) {
    const content = await readFile(fileName, 'utf8')
    if (content.includes('@pikku/core') || content.includes('@pikku/test'))
      sources.push({ fileName, content })
  }
  const specifiersOf = readModuleSpecifiersOf(sources)
  for (const [index, { fileName: file }] of sources.entries()) {
    for (const specifier of specifiersOf[index]!) {
      if (!isCoreImport(specifier) || isAllowed(specifier)) continue
      const leaf = LEAF_FOR_SUBPATH.get(specifier)
      const alias = SCENARIO_SUBPATHS.has(specifier)
        ? (scenarioEntry ??= await scenarioAlias(dir))
        : leaf && `${leafPrefix}${leaf}`

      findings.push({
        id: 'core-import',
        severity,
        message: `${relative(dir, file)} imports '${specifier}' — an app reaches Pikku through the generated '#pikku' alias, which is typed against this project, while '@pikku/core' is the ecosystem surface and carries the untyped shape`,
        path: file,
        fixHint: alias
          ? `Import the same names from '${alias}'`
          : `Nothing in '#pikku' carries these names yet — that is a gap in what the CLI emits, so please open an issue naming them. The subpaths an app may name are '@pikku/core/services' (the service implementations it picks in bootstrap), '@pikku/core/collections' (db/collections.ts) and '@pikku/core/db' (db/tables.ts and column annotations). To keep the import meanwhile, set "lint": { "coreImport": "off" } in pikku.config.json`,
      })
    }
  }

  return findings
}
