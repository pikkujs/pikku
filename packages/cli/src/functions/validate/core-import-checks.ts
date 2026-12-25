import { validationProfile } from './validation-profile.js'
import {
  InspectorHelperError,
  readModuleBindingsBatch,
} from '@pikku/inspector/native'
import { readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { collectSurface } from '../../inspector-helpers.js'
import { findPikkuRoot } from '@pikku/code-edit/verify'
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
 * The CLI loads `*.compiler.ts` and `db/collections.ts` before generation,
 * when the project has no generated leaves to import yet.
 */
// Outgoing webhook declarations and TypedWebhookService live in core (CORE_DOORS).
const ALLOWED_SUBPATHS = [
  '@pikku/core/services',
  '@pikku/core/compiler',
  '@pikku/core/collections',
  '@pikku/core/graph',
  '@pikku/core/time-series',
  '@pikku/core/webhook',
]

const isAllowed = (specifier: string) =>
  // The inspector resolves primitive declarations by this exact module identity.
  specifier === '@pikku/core/primitive' ||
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
  ['@pikku/core/cache', 'caches'],
  ['@pikku/core/channel', 'channel'],
  ['@pikku/core/check', 'check'],
  ['@pikku/core/cli', 'cli'],
  ['@pikku/core/credential', 'auth'],
  ['@pikku/core/db', 'db'],
  ['@pikku/core/keypair', 'keypairs'],
  ['@pikku/core/errors', 'error'],
  ['@pikku/core/flag', 'scopes'],
  ['@pikku/core/function', 'function'],
  ['@pikku/core/messaging', 'messaging'],
  ['@pikku/core/http', 'http'],
  ['@pikku/core/mcp', 'mcp'],
  ['@pikku/core/middleware', 'middleware'],
  ['@pikku/core/queue', 'queue'],
  ['@pikku/core/role', 'scopes'],
  ['@pikku/core/scheduler', 'scheduler'],
  ['@pikku/core/schema', 'utils'],
  ['@pikku/core/scope', 'scopes'],
  ['@pikku/core/secret', 'secrets'],
  ['@pikku/core/trigger', 'trigger'],
  ['@pikku/core/variable', 'variables'],
  ['@pikku/core/workflow', 'workflow'],
  ['@pikku/core/workflow/types', 'workflow'],
])

const partialLeaves = new Map<
  string,
  { leaf: string; names: string[]; hostOnly?: boolean }
>([
  ['@pikku/core/hmac', { leaf: 'utils', names: ['timingSafeStringEqual'] }],
  [
    '@pikku/core/lifecycle',
    {
      leaf: 'setup',
      names: [
        'pikkuPlatformServices',
        'stopSingletonServices',
        'PlatformServicesContext',
      ],
      hostOnly: true,
    },
  ],
])

/** The subpaths whose app-facing half lives behind the scenario entry. */
const SCENARIO_SUBPATHS = new Set([
  '@pikku/core/virtual-user',
  '@pikku/core/virtual-user/conversation',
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

export type PikkuConfigFile = {
  lint?: unknown
  addon?: unknown
  main?: unknown
  ignoreFiles?: unknown
}

/**
 * Where the check's `lint` settings live. A main package's own config may hold
 * only `"main": true` — any other key is refused in favour of the root — so for
 * a main package the project root's config is read, the same file every other
 * project-wide setting comes from. Addons and standalone projects keep their own.
 */
export const lintConfigFor = async (
  dir: string,
  own: PikkuConfigFile | null
): Promise<{ config: PikkuConfigFile | null; file: string }> => {
  const ownFile = join(dir, 'pikku.config.json')
  if (own?.main !== true) return { config: own, file: ownFile }
  const rootDir = findPikkuRoot(dirname(dir))
  if (!rootDir) return { config: own, file: ownFile }
  const file = join(rootDir, 'pikku.config.json')
  return { config: await readJsonSafe<PikkuConfigFile>(file), file }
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
  dir: string,
  hosted = false
): Promise<ValidateFinding[]> => {
  const pikkuConfig = await readJsonSafe<PikkuConfigFile>(
    join(dir, 'pikku.config.json')
  )
  const lintConfig = await lintConfigFor(dir, pikkuConfig)
  const severity = severityFor(lintConfig.config)
  if (severity === 'off') return []
  // An addon's generated tree roots one level down (see pikku-cli-config.ts).
  const pkg = await readJsonSafe<PackageManifest>(join(dir, 'package.json'))
  const leafPrefix =
    pikkuConfig?.addon &&
    pkg?.imports?.['#pikku/*'] !== './.pikku/addon/*/index.ts'
      ? '#pikku/addon/'
      : '#pikku/'
  const owner =
    pikkuConfig?.addon || pikkuConfig?.main ? findPikkuRoot(dirname(dir)) : dir
  const platform = !hosted && owner && validationProfile(owner) === 'platform'
  let surface: Awaited<ReturnType<typeof collectSurface>> | undefined

  const findings: ValidateFinding[] = []
  let scenarioEntry: string | undefined

  const sources: { fileName: string; content: string }[] = []
  for (const fileName of await collectAppSources(dir)) {
    if (platform && !/^(?:src|test|tests)[\\/]/.test(relative(dir, fileName)))
      continue
    const content = await readFile(fileName, 'utf8')
    if (content.includes('@pikku/core') || content.includes('@pikku/test'))
      sources.push({ fileName, content })
  }
  let bindings: ReturnType<typeof readModuleBindingsBatch>
  try {
    bindings = readModuleBindingsBatch(sources)
  } catch (error) {
    if (!(error instanceof InspectorHelperError)) throw error
    return [
      {
        id: 'core-import',
        severity,
        path: dir,
        message: `Could not inspect core imports. ${error.message}`,
        fixHint:
          'Select a working native inspector matching this CLI with readModuleBindingsBatch support, then rerun validation.',
      },
    ]
  }
  for (const [index, { fileName: file }] of sources.entries()) {
    for (const { module: specifier, names } of bindings[index]!) {
      if (!isCoreImport(specifier) || isAllowed(specifier)) continue
      if (
        pikkuConfig?.addon &&
        (specifier === '@pikku/core/incidents' ||
          specifier === '@pikku/core/telemetry-store')
      )
        continue
      let leaf = LEAF_FOR_SUBPATH.get(specifier)
      const partial = partialLeaves.get(specifier)
      if (
        partial &&
        !(partial.hostOnly && pikkuConfig?.addon) &&
        names.length &&
        names.every((name) => partial.names.includes(name))
      ) {
        leaf = partial.leaf
      }
      const alias = SCENARIO_SUBPATHS.has(specifier)
        ? (scenarioEntry ??= await scenarioAlias(dir))
        : leaf && `${leafPrefix}${leaf}`

      if (platform && leaf !== 'error' && leaf !== 'db') {
        if (!alias) continue
        surface ??= await collectSurface(dir, { importsSubpath: '#pikku/*' })
        const exported = surface.find(
          (entry) => entry.subpath === alias
        )?.symbols
        if (!exported) continue
        if (
          !names.length ||
          !names.every((name) =>
            exported.some((symbol) => symbol.name === name)
          )
        )
          continue
      }
      findings.push({
        id: 'core-import',
        severity,
        message: `${relative(dir, file)} imports '${specifier}' — an app reaches Pikku through the generated '#pikku' alias, which is typed against this project, while '@pikku/core' is the ecosystem surface and carries the untyped shape`,
        path: file,
        fixHint: alias
          ? `Import the same names from '${alias}'`
          : `Nothing in '#pikku' carries these names yet — that is a gap in what the CLI emits, so please open an issue naming them. '@pikku/core/services' is the one subpath an app may name, for the service implementations it picks in bootstrap. To keep the import meanwhile, set "lint": { "coreImport": "off" } in ${relative(dir, lintConfig.file)}`,
      })
    }
  }

  return findings
}
