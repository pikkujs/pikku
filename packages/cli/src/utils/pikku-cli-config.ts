import {
  join,
  dirname,
  resolve,
  relative,
  isAbsolute,
  parse as parsePath,
} from 'path'
import { readdir, readFile } from 'fs/promises'
import { existsSync, realpathSync } from 'fs'
import type {
  PikkuCLIConfig,
  PikkuCLIInput,
  PikkuScaffoldFeature,
} from '../../types/config.js'
import {
  analyticsOriginLockEnabled,
  resolveScaffoldFeature,
} from './resolve-scaffold-feature.js'
import type { CLILogger } from '../services/cli-logger.service.js'
import {
  LocalVariablesService,
  type VariablesService,
} from '@pikku/core/services'
import { setScaffoldWriteGuard } from './file-writer.js'
import {
  ROOT_CONFIG_ENV,
  assertMainConfigIsMarker,
  orderAddonPackages,
  projectSourceDirs,
  resolveWorkspacePackages,
  defaultScaffoldDir,
} from './project-packages.js'
import { PikkuCLIConfigError } from './pikku-cli-config-error.js'
import { assertAddonScaffoldsNothing } from './assert-addon-scaffolds-nothing.js'
import { assertKnownConfigKeys } from './config-keys.js'
import { assertContentConfig } from './content-buckets.js'
import { normalizeEnvironments } from './normalize-environments.js'
import { DEFAULT_ADDON_REGISTRY } from './remote-addon-sync.js'
import { byName } from './by-name.js'

// Frontend glue a person still places in the frontend's own source. The
// clients themselves are SDK outputs and not config keys (REMOVED_CLIENT_FILES).
const CLIENT_FILE_KEYS = [
  'typesFile',
  'envFile',
  'rpcFile',
  'authClientFile',
  'nextBackendFile',
  'nextHTTPFile',
  'tanstackStartFile',
] as const

export const DEFAULT_IGNORE_FILES = [
  '**/*.test.ts',
  '**/*.spec.ts',
  '**/node_modules/**',
  '**/dist/**',
]

export const getPikkuCLIConfig = async (
  logger: CLILogger,
  configFile: string | undefined = undefined,
  requiredFields: Array<keyof PikkuCLIConfig>,
  exitProcess: boolean = false,
  outDirOverride?: string,
  variables: VariablesService = new LocalVariablesService()
): Promise<PikkuCLIConfig> => {
  const config = await _getPikkuCLIConfig(
    logger,
    configFile,
    requiredFields,
    exitProcess,
    outDirOverride,
    variables
  )
  return config
}

/**
 * Like `getPikkuCLIConfig`, but returns null when the project has no config at
 * all rather than throwing.
 *
 * Some commands are meant to run *outside* a Pikku project: `pikku skills
 * install` seeds a repo's agent skills, which is something you do before there
 * is a pikku.config.json to read. Requiring one to find out there isn't one is
 * a chicken-and-egg. A config that exists but is broken still throws — that is
 * a real error, and staying quiet about it would hide it.
 */
export const tryGetPikkuCLIConfig = async (
  logger: CLILogger,
  configFile: string | undefined = undefined,
  requiredFields: Array<keyof PikkuCLIConfig>,
  outDirOverride?: string,
  variables?: VariablesService
): Promise<PikkuCLIConfig | null> => {
  const resolved = configFile ?? (await findConfigFileOrNull())
  if (!resolved) {
    return null
  }
  return await getPikkuCLIConfig(
    logger,
    resolved,
    requiredFields,
    false,
    outDirOverride,
    variables
  )
}

export async function findConfigFileOrNull(): Promise<string | null> {
  let dir = process.cwd()
  const { root } = parsePath(dir)
  while (true) {
    // The first match wins, so two config files must not be a coin toss.
    const files = (await readdir(dir)).sort()
    const match = files.find((f) => /pikku\.config\.(ts|js|json)$/.test(f))
    if (match) return join(dir, match)
    // Stop if we've reached the git repo root or the filesystem root
    const hasGit = files.includes('.git')
    if (hasGit || dir === root) break
    dir = dirname(dir)
  }
  return null
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.pikku',
  '.output',
  'coverage',
  '.cache',
])

/** pikku.config files below `start`, at most `depth` directories down, never inside generated or vendored folders. */
export async function findConfigFilesBelow(
  start: string,
  depth = 3
): Promise<string[]> {
  const found: string[] = []
  const walk = async (dir: string, level: number): Promise<void> => {
    let entries
    try {
      entries = (await readdir(dir, { withFileTypes: true })).sort(byName)
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isFile() && /^pikku\.config\.(ts|js|json)$/.test(entry.name))
        found.push(join(dir, entry.name))
      else if (
        entry.isDirectory() &&
        level < depth &&
        !SKIP_DIRS.has(entry.name) &&
        !entry.name.startsWith('.')
      )
        await walk(join(dir, entry.name), level + 1)
    }
  }
  await walk(start, 0)
  return found.sort()
}

async function findConfigFile(): Promise<string> {
  const configFile = await findConfigFileOrNull()
  if (configFile) return configFile
  // Run from the repo root of a workspace: the project is a few folders down. One config there is unambiguous; several are not.
  const below = await findConfigFilesBelow(process.cwd())
  if (below.length === 1) {
    console.error(
      `Using ${relative(process.cwd(), below[0]!)} (found below the current directory)`
    )
    return below[0]!
  }
  throw new PikkuCLIConfigError(
    below.length > 1
      ? `No pikku.config.json in ${process.cwd()} or any directory above it, and several below it: ${below.map((f) => relative(process.cwd(), f)).join(', ')}. Run this from the project's folder or pass --config <path>.`
      : `No pikku.config.json in ${process.cwd()} or any directory above it. Run this from inside a pikku project, create one with \`pikku init\`, or pass --config <path>.`
  )
}

export { PikkuCLIConfigError }

/**
 * The two schema registers must be two directories.
 *
 * `saveSchemas` owns whatever directory it is given: it writes `register.gen.ts`
 * and prunes every schema file that its own required-set does not name. Point the
 * scenario write at `schemaDirectory` and the second call overwrites the app's
 * register with the scenario-only one and deletes the app's schema files — the
 * exact leak the split exists to prevent, silently, and only in a deployed
 * bundle. Nothing downstream can detect it, so it is rejected here.
 */
export const assertSchemaDirectoriesAreDistinct = (
  config: Pick<PikkuCLIConfig, 'schemaDirectory' | 'scenarioSchemaDirectory'>
) => {
  const { schemaDirectory, scenarioSchemaDirectory } = config
  if (!schemaDirectory || !scenarioSchemaDirectory) {
    return
  }
  if (resolve(schemaDirectory) === resolve(scenarioSchemaDirectory)) {
    throw new PikkuCLIConfigError(
      `scenarioSchemaDirectory must not be the same directory as schemaDirectory (both resolve to ${resolve(schemaDirectory)}). Scenario schemas are written with their own register, which would replace the application one.`
    )
  }
}

/**
 * The `metaLocale` a project gets when its config does not name one.
 *
 * English, and it stays English for almost every project — the field changes
 * what the Console reads back to a human, not who the product is for.
 */
export const DEFAULT_META_LOCALE = 'en'

/**
 * `metaLocale` is handed on to codegen and the Console as a language tag, so a
 * value they cannot interpret is worse than none: it degrades quietly to "some
 * language" a long way from the line that is wrong. `Intl.getCanonicalLocales`
 * is the BCP-47 grammar Node already ships, and it catches the mistake people
 * actually make — `de_DE` with a POSIX underscore where BCP-47 wants `de-DE`.
 *
 * It returns the canonical spelling rather than what was typed, so `EN-gb` and
 * `en-GB` are one value downstream instead of two that never compare equal.
 */
export const normalizeMetaLocale = (metaLocale: unknown): string => {
  if (metaLocale === undefined || metaLocale === null) {
    return DEFAULT_META_LOCALE
  }

  if (typeof metaLocale === 'string') {
    try {
      const [canonical] = Intl.getCanonicalLocales(metaLocale.trim())
      if (canonical) {
        return canonical
      }
    } catch {
      // Falls through to the shared error below — the reader needs the same
      // explanation whether the tag was malformed or the wrong type entirely.
    }
  }

  throw new PikkuCLIConfigError(
    `metaLocale in pikku.config.json is not a language tag: ${JSON.stringify(metaLocale)}. ` +
      `Use a BCP-47 code — "en", "de", "pt-BR" — with a hyphen rather than an underscore. ` +
      `It sets the language of the meta the Console renders back to your team (function and step descriptions, feature and scenario names). ` +
      `Identifiers stay English regardless, and the language the app speaks to its users is defaultLocale in active.json, not this.`
  )
}

/**
 * Make each frontend's paths absolute and fill in the `serve` defaults.
 *
 * The trailing slash is stripped because a mount matches with
 * `pathname === prefix || pathname.startsWith(prefix + '/')`, under which a
 * stored `/app/` matches nothing at all — a frontend that silently never
 * appears rather than an error anyone can act on.
 */
export const resolveFrontends = (
  frontends: NonNullable<PikkuCLIInput['frontends']>,
  configDir: string
): NonNullable<PikkuCLIConfig['frontends']> => {
  const resolved: NonNullable<PikkuCLIConfig['frontends']> = {}
  const served: string[] = []

  for (const [name, frontend] of Object.entries(frontends)) {
    if (!frontend || typeof frontend.cwd !== 'string' || !frontend.cwd) {
      throw new PikkuCLIConfigError(
        `frontends.${name}.cwd is required — it names the frontend's project directory, where its package.json is`
      )
    }
    const cwd = isAbsolute(frontend.cwd)
      ? frontend.cwd
      : join(configDir, frontend.cwd)
    const dist = frontend.dist ?? 'dist'

    const { serve, ...rest } = frontend
    let resolvedServe: { urlPrefix: string; spaFallback: boolean } | undefined
    if (serve) {
      const options = serve === true ? {} : serve
      const urlPrefix = options.urlPrefix ?? '/'
      if (!urlPrefix.startsWith('/')) {
        throw new PikkuCLIConfigError(
          `frontends.${name}.serve.urlPrefix must start with "/" — got "${urlPrefix}"`
        )
      }
      if (frontend.kind === 'ssr' && urlPrefix !== '/') {
        throw new PikkuCLIConfigError(
          `frontends.${name}.serve.urlPrefix must be "/" for a frontend of kind "ssr", which renders every unclaimed path — got "${urlPrefix}"`
        )
      }
      resolvedServe = {
        urlPrefix: urlPrefix === '/' ? '/' : urlPrefix.replace(/\/+$/, ''),
        spaFallback: options.spaFallback ?? true,
      }
      served.push(name)
    }

    resolved[name] = {
      ...rest,
      cwd,
      dist: isAbsolute(dist) ? dist : join(cwd, dist),
      ...(resolvedServe ? { serve: resolvedServe } : {}),
    }
  }

  if (served.length > 1) {
    throw new PikkuCLIConfigError(
      `frontends ${served.join(' and ')} both set "serve", but a pikku server serves one frontend — a standalone build embeds a single directory. Keep "serve" on the one the server should show.`
    )
  }
  return resolved
}

/**
 * The field's former name, kept only to say it moved.
 *
 * `locale` shipped in 0.12.120 and nothing has ever read it, so dropping it
 * silently would cost nobody anything at runtime — but it would cost them the
 * one thing the rename was for. A config that still says `locale` is a config
 * whose author believed it did something; leaving it to be ignored teaches the
 * opposite of the distinction the new name exists to draw.
 */
const assertMetaLocaleNotSpelledLocale = (result: Record<string, unknown>) => {
  if (!('locale' in result)) {
    return
  }

  throw new PikkuCLIConfigError(
    `locale in pikku.config.json has been renamed to metaLocale. ` +
      `Rename the field — the value is unchanged. ` +
      `It was renamed because "locale", sitting beside baseLocale, defaultLocale and supportedLocales, reads as the language your app speaks to its users; it is not that. ` +
      `It is the language of the meta the Console renders back to your team — function and step descriptions, feature and scenario names. ` +
      `What a visitor opens the app in is defaultLocale in active.json.`
  )
}

/**
 * Where a removed generated-file key now lives. A client, or the map it is
 * typed by, is an output of the backend that serves it, written to a fixed
 * place by `pikku all`; a config that still names a path believes it can move
 * one, so the loader refuses and says where the file went.
 */
const SDK_HOME = '.pikku/sdk/<backend>/exposed/'
const REMOVED_CLIENT_FILES: Record<string, string> = {
  fetchFile: `${SDK_HOME}pikku-fetch.gen.ts`,
  websocketFile: `${SDK_HOME}pikku-websocket.gen.ts`,
  rpcWiringsFile: `${SDK_HOME}pikku-rpc.gen.ts`,
  reactQueryFile: `${SDK_HOME}pikku-react-query.gen.ts`,
  realtimeFile: `${SDK_HOME}pikku-realtime.gen.ts`,
  queueWiringsFile: `${SDK_HOME}pikku-queue.gen.ts`,
  scopesFile: `${SDK_HOME}pikku-scope-client.gen.ts`,
  mcpJsonFile: '.pikku/backends/<backend>/mcp/mcp.gen.json',
}
const REMOVED_TOP_LEVEL_FILES: Record<string, string> = {
  httpMapDeclarationFile: `${SDK_HOME}contract/ (the backend's HTTP map)`,
  rpcMapDeclarationFile: `${SDK_HOME}contract/ (the backend's RPC map)`,
  channelsMapDeclarationFile: `${SDK_HOME}contract/ (the backend's channel map)`,
  rpcRemoteMapDeclarationFile:
    '.pikku/sdk/<backend>/remote/ (only for a backend with remote functions)',
  mcpJsonFile: '.pikku/backends/<backend>/mcp/mcp.gen.json',
}

const assertNoRemovedClientFiles = (
  config: Record<string, unknown>,
  file: string
) => {
  for (const [key, home] of Object.entries(REMOVED_TOP_LEVEL_FILES)) {
    if (key in config) {
      throw new PikkuCLIConfigError(
        `${key} in ${file} is no longer a config key. It is generated for each backend at ${home}; delete it.`
      )
    }
  }
  const clientFiles = config.clientFiles
  if (clientFiles && typeof clientFiles === 'object') {
    for (const [key, home] of Object.entries(REMOVED_CLIENT_FILES)) {
      if (key in clientFiles) {
        throw new PikkuCLIConfigError(
          `clientFiles.${key} in ${file} is no longer a config key. \`pikku all\` generates it for each backend at ${home}; delete it and import it from there (see docs/MIGRATION.md).`
        )
      }
    }
  }
}

const DEPLOY_TARGETS = ['serverless', 'server']
const PROJECT_DEPLOY_KEYS = [
  'providers',
  'provider',
  'target',
  'serverlessIncompatible',
  'mangleIdentifiers',
  'splitting',
  'bundler',
]
const BACKEND_DEPLOY_KEYS = ['provider', 'target', 'grouping', 'embed']
const FRONTEND_DEPLOY_KEYS = ['provider', 'target']

const assertDeployOverride = (
  at: string,
  value: Record<string, unknown>,
  allowed: string[],
  file: string
) => {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new PikkuCLIConfigError(
        `${at}.${key} in ${file} is not a deploy key here. Allowed: ${allowed.join(', ')}.`
      )
    }
  }
  if (value.provider !== undefined && typeof value.provider !== 'string') {
    throw new PikkuCLIConfigError(
      `${at}.provider in ${file} must be a provider name — got ${JSON.stringify(value.provider)}`
    )
  }
  if (
    value.target !== undefined &&
    !DEPLOY_TARGETS.includes(value.target as string)
  ) {
    throw new PikkuCLIConfigError(
      `${at}.target in ${file} must be 'serverless' or 'server' — got ${JSON.stringify(value.target)}`
    )
  }
}

/**
 * `deploy` is the project's default for every backend and frontend; each
 * backend and frontend overrides `provider` and `target` in its own `deploy`.
 * Keys that used to live at the project level and now belong to a backend are
 * refused, naming the new home.
 */
const assertDeployShape = (config: Record<string, unknown>, file: string) => {
  const deploy = config.deploy
  if (deploy !== undefined) {
    if (!deploy || typeof deploy !== 'object' || Array.isArray(deploy)) {
      throw new PikkuCLIConfigError(`deploy in ${file} must be an object.`)
    }
    const project = deploy as Record<string, unknown>
    if ('defaultProvider' in project) {
      throw new PikkuCLIConfigError(
        `deploy.defaultProvider in ${file} is now deploy.provider; a backend or frontend overrides it in its own deploy.provider.`
      )
    }
    if ('defaultTarget' in project) {
      throw new PikkuCLIConfigError(
        `deploy.defaultTarget in ${file} is now deploy.target; a backend or frontend overrides it in its own deploy.target.`
      )
    }
    if ('contributors' in project) {
      throw new PikkuCLIConfigError(
        `deploy.contributors is no longer read — remove it from ${file}. Create the service in pikkuServices, or return it from the host's platform services module; see docs/MIGRATION.md`
      )
    }
    for (const key of ['grouping', 'embed']) {
      if (key in project) {
        throw new PikkuCLIConfigError(
          `deploy.${key} in ${file} has moved to backends.<name>.deploy.${key}; ${key} is per backend.`
        )
      }
    }
    assertDeployOverride('deploy', project, PROJECT_DEPLOY_KEYS, file)
  }

  const backends = config.backends
  if (backends && typeof backends === 'object') {
    for (const [name, entry] of Object.entries(backends)) {
      const own = (entry as Record<string, unknown> | undefined)?.deploy
      if (own === undefined) continue
      if (!own || typeof own !== 'object' || Array.isArray(own)) {
        throw new PikkuCLIConfigError(
          `backends.${name}.deploy in ${file} must be an object.`
        )
      }
      assertDeployOverride(
        `backends.${name}.deploy`,
        own as Record<string, unknown>,
        BACKEND_DEPLOY_KEYS,
        file
      )
    }
  }

  const frontends = config.frontends
  if (frontends && typeof frontends === 'object') {
    for (const [name, entry] of Object.entries(frontends)) {
      const own = (entry as Record<string, unknown> | undefined)?.deploy
      if (own === undefined || typeof own === 'boolean') continue
      if (!own || typeof own !== 'object' || Array.isArray(own)) {
        throw new PikkuCLIConfigError(
          `frontends.${name}.deploy in ${file} must be false or an object with provider and target.`
        )
      }
      assertDeployOverride(
        `frontends.${name}.deploy`,
        own as Record<string, unknown>,
        FRONTEND_DEPLOY_KEYS,
        file
      )
    }
  }
}

/**
 * Backends are the one place a project says what it builds.
 *
 * `namedFilters`, a config-file `filters` and `extends` each answered a piece of
 * that question before `backends` existed. They are refused, naming the new
 * home, rather than read: a config that still sets one believes it does
 * something, and silently ignoring it would teach the opposite.
 */
const assertBackendsDeclared = (
  config: Record<string, unknown>,
  configDir: string
) => {
  const file = `${configDir}/pikku.config.json`
  if ('extends' in config) {
    throw new PikkuCLIConfigError(
      `extends in ${file} is no longer supported. One root config declares every backend: copy what the parent config set into this file and delete "extends".`
    )
  }
  assertNoRemovedClientFiles(config, file)
  assertDeployShape(config, file)
  if ('namedFilters' in config) {
    throw new PikkuCLIConfigError(
      `namedFilters in ${file} has moved to backends. Declare each preset as a backend: "backends": { "<name>": { "filter": { ... } } }, and select one with \`pikku all --backend <name>\`.`
    )
  }
  if ('filters' in config) {
    throw new PikkuCLIConfigError(
      `filters in ${file} has moved to backends.<name>.filter. Declare the build it describes as a backend: "backends": { "<name>": { "filter": { ... } } }.`
    )
  }

  assertMetaLocaleNotSpelledLocale(config)
  assertKnownConfigKeys(config, file)
  assertContentConfig(config, file)
  assertAddonScaffoldsNothing(config, file)

  // An addon is a package other projects wire, not a server; it builds no backend.
  // A main or addon package of a root project is run for that root,
  // which builds the backends from what they generate.
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  if (config.addon || process.env.PIKKU_PACKAGE_PASS === '1') {
    return
  }

  const backends = config.backends
  const names =
    backends && typeof backends === 'object' && !Array.isArray(backends)
      ? Object.keys(backends)
      : []
  const frontends = config.frontends
  const frontendNames =
    frontends && typeof frontends === 'object' && !Array.isArray(frontends)
      ? Object.keys(frontends)
      : []
  if (names.length === 0 && frontendNames.length === 0) {
    throw new PikkuCLIConfigError(
      `${file} declares no backends and no frontends. Declare at least one of backends or frontends (addon projects are exempt): "backends": { "api": { "filter": {} } }. An empty filter carries every function.`
    )
  }

  const ports = new Map<number, string>()
  for (const name of names) {
    const entry = (backends as Record<string, any>)[name] ?? {}
    if (entry.publish !== undefined && typeof entry.publish !== 'boolean') {
      throw new PikkuCLIConfigError(
        `backends.${name}.publish in ${file} must be true or false — got ${JSON.stringify(entry.publish)}`
      )
    }
    const port = entry.dev?.port
    if (port === undefined) {
      if (names.length > 1) {
        throw new PikkuCLIConfigError(
          `backends.${name}.dev.port is required in ${file}: ${names.length} backends are declared and each runs as its own process on its own port.`
        )
      }
      continue
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new PikkuCLIConfigError(
        `backends.${name}.dev.port in ${file} must be an integer between 1 and 65535 — got ${JSON.stringify(port)}`
      )
    }
    const other = ports.get(port)
    if (other) {
      throw new PikkuCLIConfigError(
        `backends.${other} and backends.${name} both set dev.port ${port} in ${file}; each backend needs its own port.`
      )
    }
    ports.set(port, name)
  }
}

type MainPass = { mainDir: string; rootConfigFile: string }

/**
 * A config marked `"main": true`, loaded while the root's pass names its
 * config in ROOT_CONFIG_ENV, is the main package's pass: it reads the root's
 * config. The main config itself may hold nothing but the marker.
 */
const resolveMainPass = async (
  configFile: string
): Promise<MainPass | undefined> => {
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  const rootConfigFile = process.env[ROOT_CONFIG_ENV]
  if (!rootConfigFile) return undefined
  const own = JSON.parse(await readFile(configFile, 'utf-8'))
  if (own?.main !== true) return undefined
  assertMainConfigIsMarker(own, configFile, rootConfigFile)
  return {
    mainDir: dirname(resolve(configFile)),
    rootConfigFile: resolve(rootConfigFile),
  }
}

const assertMainPassIsRootMain = (
  mainPass: MainPass,
  mainPackage: { dir: string } | undefined,
  rootConfigFile: string
): void => {
  if (
    !mainPackage ||
    realpathSync(mainPackage.dir) !== realpathSync(mainPass.mainDir)
  ) {
    throw new PikkuCLIConfigError(
      `${mainPass.mainDir} ran as the main package of ${rootConfigFile}, but ${mainPackage ? `that root's main package is ${mainPackage.dir}` : 'that root has no main package'}.`
    )
  }
}

const _getPikkuCLIConfig = async (
  logger: CLILogger,
  configFile: string | undefined = undefined,
  requiredFields: Array<keyof PikkuCLIConfig>,
  exitProcess: boolean = false,
  outDirOverride?: string,
  variables: VariablesService = new LocalVariablesService()
): Promise<PikkuCLIConfig> => {
  configFile = resolve(configFile ?? (await findConfigFile()))

  try {
    const mainPass = await resolveMainPass(configFile)
    if (mainPass) configFile = mainPass.rootConfigFile
    const file = await readFile(configFile, 'utf-8')
    const configDir = dirname(configFile)
    const config: PikkuCLIInput = JSON.parse(file)
    assertBackendsDeclared(
      config as unknown as Record<string, unknown>,
      configDir
    )
    const rootDir = config.rootDir
      ? resolve(configDir, config.rootDir)
      : configDir
    const workspace = await resolveWorkspacePackages(configFile, rootDir)
    const addonPackages = orderAddonPackages(workspace.addons, configFile)
    const mainPackage = workspace.main
    if (mainPass) assertMainPassIsRootMain(mainPass, mainPackage, configFile)
    // The runtime directory: the PIKKU_RUNTIME_DIR variable for this run, else
    // the config's runtimeDir, else .pikku-runtime. A host that keeps one
    // project's data outside its checkout (a home directory per user, say)
    // cannot write that path into a committed pikku.config.json. A relative
    // value is resolved against rootDir with the other *Dir keys below. The
    // variables service parses JSON-looking values, so a numeric directory
    // name comes back as a number: hence String().
    const runtimeDirVariable = await variables.get('PIKKU_RUNTIME_DIR')
    const runtimeDir =
      (runtimeDirVariable == null ? '' : String(runtimeDirVariable).trim()) ||
      config.runtimeDir ||
      '.pikku-runtime'
    const result: PikkuCLIConfig = {
      ...(config as unknown as PikkuCLIConfig),
      // The main package's pass is the root project read from the main
      // package: the root's addons are passed already, and only the main
      // package's own source is inspected, into its own `.pikku`.
      addonPackages: mainPass ? [] : addonPackages,
      mainPackage,
      environments: normalizeEnvironments(
        config,
        `${configDir}/pikku.config.json`
      ),
      // One generated tree per project: the main package's when it has one,
      // for the root run and the main pass alike.
      outDir: join(mainPackage?.dir ?? configDir, '.pikku'),
      configDir,
      configPath: configFile,
      packageMappings: config.packageMappings || {},
      rootDir,
      runtimeDir,
      sourceDirs: mainPass ? [mainPackage!.entry] : projectSourceDirs(rootDir),
      registry: config.registry ?? DEFAULT_ADDON_REGISTRY,
      ignoreFiles: config.ignoreFiles ?? DEFAULT_IGNORE_FILES,
      schema: {
        additionalProperties: false,
        supportsImportAttributes: true,
        ...config.schema,
      },
    }

    // Override outDir if provided via CLI flag (must happen before derived paths)
    if (outDirOverride) {
      result.outDir = isAbsolute(outDirOverride)
        ? outDirOverride
        : resolve(result.rootDir, outDirOverride)
    }

    // An addon's whole generated tree roots one level down, so every leaf it
    // authors is reached as `#pikku/addon/<leaf>`. tsconfig `paths` are global
    // to a tsx process rather than scoped to the package that declared them, so
    // a linked addon's `#pikku/function` would otherwise match the *host
    // application's* flat leaf and type the addon's functions against the
    // host's services. An application generates nothing at this depth, so the
    // pattern finds no candidate and resolution falls back to Node's
    // per-package `imports`, which is package-scoped by definition.
    if (result.addon) {
      result.outDir = join(result.outDir, 'addon')
    }

    // Create transport/event directories
    const functionDir = join(result.outDir, 'function')
    const httpDir = join(result.outDir, 'http')
    const channelDir = join(result.outDir, 'channel')
    const rpcDir = join(result.outDir, 'rpc')
    const schedulerDir = join(result.outDir, 'scheduler')
    const queueDir = join(result.outDir, 'queue')
    const workflowDir = join(result.outDir, 'workflow')
    const mcpDir = join(result.outDir, 'mcp')
    const cliDir = join(result.outDir, 'cli')
    const middlewareDir = join(result.outDir, 'middleware')

    // Create directories if they don't exist (will be done lazily when files are written)

    if (!result.schemaDirectory) {
      result.schemaDirectory = join(result.outDir, 'schemas')
    }
    if (!result.customTypesDeclarationFile) {
      result.customTypesDeclarationFile = join(
        result.outDir,
        'pikku-custom-types.gen.d.ts'
      )
    }

    // Functions
    if (!result.functionsFile) {
      result.functionsFile = join(functionDir, 'pikku-functions.gen.ts')
    }
    if (!result.functionsMetaFile) {
      result.functionsMetaFile = join(
        functionDir,
        'pikku-functions-meta.gen.ts'
      )
    }
    if (!result.functionsMetaJsonFile) {
      result.functionsMetaJsonFile = join(
        functionDir,
        'pikku-functions-meta.gen.json'
      )
    }
    if (!result.functionTypesFile) {
      result.functionTypesFile = join(
        functionDir,
        'pikku-function-types.gen.ts'
      )
    }

    if (!result.middlewareTypesFile) {
      result.middlewareTypesFile = join(
        middlewareDir,
        'pikku-middleware-types.gen.ts'
      )
    }

    const setupDir = join(result.outDir, 'setup')
    if (!result.setupTypesFile) {
      result.setupTypesFile = join(setupDir, 'pikku-setup-types.gen.ts')
    }
    if (!result.addonSetupTypesFile) {
      result.addonSetupTypesFile = join(
        setupDir,
        'pikku-addon-setup-types.gen.ts'
      )
    }

    // Sits in the same directory as the better-auth wrapper so both reach the
    // reader as `#pikku/auth`, but is written unconditionally: every project
    // decides who may call a function, only some projects use better-auth.
    if (!result.authGuardsFile) {
      result.authGuardsFile = join(
        result.outDir,
        'auth',
        'pikku-auth-types.gen.ts'
      )
    }

    // HTTP
    if (!result.httpWiringsFile) {
      result.httpWiringsFile = join(httpDir, 'pikku-http-wirings.gen.ts')
    }
    if (!result.httpWiringMetaFile) {
      result.httpWiringMetaFile = join(
        httpDir,
        'pikku-http-wirings-meta.gen.ts'
      )
    }
    if (!result.httpWiringMetaJsonFile) {
      result.httpWiringMetaJsonFile = join(
        httpDir,
        'pikku-http-wirings-meta.gen.json'
      )
    }
    if (!result.httpContractsMetaJsonFile) {
      result.httpContractsMetaJsonFile = join(
        httpDir,
        'pikku-http-contracts-meta.gen.json'
      )
    }
    if (!result.httpContractsMetaFile) {
      result.httpContractsMetaFile = join(
        httpDir,
        'pikku-http-contracts-meta.gen.ts'
      )
    }
    if (!result.httpMapDeclarationFile) {
      result.httpMapDeclarationFile = join(
        httpDir,
        'pikku-http-wirings-map.gen.d.ts'
      )
    }
    if (!result.httpTypesFile) {
      result.httpTypesFile = join(httpDir, 'pikku-http-types.gen.ts')
    }

    // Messaging
    const messagingDir = join(result.outDir, 'messaging')
    if (!result.messagingTypesFile) {
      result.messagingTypesFile = join(
        result.outDir,
        'messaging',
        'pikku-messaging-types.gen.ts'
      )
    }
    if (!result.messagingWiringFile) {
      result.messagingWiringFile = join(
        messagingDir,
        'pikku-messaging-wirings.gen.ts'
      )
    }
    if (!result.messagingWiringMetaFile) {
      result.messagingWiringMetaFile = join(
        messagingDir,
        'pikku-messaging-wirings-meta.gen.ts'
      )
    }
    if (!result.messagingWiringMetaJsonFile) {
      result.messagingWiringMetaJsonFile = join(
        messagingDir,
        'pikku-messaging-wirings-meta.gen.json'
      )
    }

    // Channels/WebSocket
    if (!result.channelsWiringFile) {
      result.channelsWiringFile = join(channelDir, 'pikku-channels.gen.ts')
    }
    if (!result.channelsWiringMetaFile) {
      result.channelsWiringMetaFile = join(
        channelDir,
        'pikku-channels-meta.gen.ts'
      )
    }
    if (!result.channelsWiringMetaJsonFile) {
      result.channelsWiringMetaJsonFile = join(
        channelDir,
        'pikku-channels-meta.gen.json'
      )
    }
    if (!result.channelContractsMetaJsonFile) {
      result.channelContractsMetaJsonFile = join(
        channelDir,
        'pikku-channel-contracts-meta.gen.json'
      )
    }
    if (!result.channelContractsMetaFile) {
      result.channelContractsMetaFile = join(
        channelDir,
        'pikku-channel-contracts-meta.gen.ts'
      )
    }
    if (!result.channelsMapDeclarationFile) {
      result.channelsMapDeclarationFile = join(
        channelDir,
        'pikku-channels-map.gen.d.ts'
      )
    }
    if (!result.channelsTypesFile) {
      result.channelsTypesFile = join(channelDir, 'pikku-channel-types.gen.ts')
    }

    // RPC (internal and addon)
    if (!result.rpcInternalWiringMetaFile) {
      result.rpcInternalWiringMetaFile = join(
        rpcDir,
        'pikku-rpc-wirings-meta.internal.gen.ts'
      )
    }

    if (!result.rpcInternalWiringMetaJsonFile) {
      result.rpcInternalWiringMetaJsonFile = join(
        rpcDir,
        'pikku-rpc-wirings-meta.internal.gen.json'
      )
    }

    if (!result.rpcInternalMapDeclarationFile) {
      result.rpcInternalMapDeclarationFile = join(
        rpcDir,
        'pikku-rpc-wirings-map.internal.gen.d.ts'
      )
    }

    if (!result.rpcMapDeclarationFile) {
      result.rpcMapDeclarationFile = join(
        rpcDir,
        'pikku-rpc-wirings-map.gen.d.ts'
      )
    }

    if (!result.rpcRemoteMapDeclarationFile) {
      result.rpcRemoteMapDeclarationFile = join(
        rpcDir,
        'pikku-rpc-wirings-map.remote.gen.d.ts'
      )
    }

    // Scaffold directory for auto-generated wiring files. A project inspects
    // its own directory, so the scaffold lands in it, under `src/scaffold`; with
    // a main package it lands in that package, where its dependencies resolve.
    const scaffoldDir =
      result.scaffold?.pikkuDir ?? defaultScaffoldDir(result.rootDir)
    const resolvedScaffoldDir = isAbsolute(scaffoldDir)
      ? scaffoldDir
      : join(result.rootDir, scaffoldDir)
    result.resolvedScaffoldDir = resolvedScaffoldDir

    // Per-unit deploy codegen re-runs the whole of `pikku all` with `--outDir`
    // pointed at one unit's `.pikku`. It needs the `.pikku` artifacts and
    // nothing else — the scaffold is project source, and regenerating it under
    // a redirected outDir rewrites the developer's imports to point inside
    // `.deploy/`. The variables service JSON-parses, so `'1'` arrives as the
    // number 1: compared through String().
    const deployCodegen =
      String(await variables.get('PIKKU_DEPLOY_CODEGEN')) === '1'
    setScaffoldWriteGuard(
      deployCodegen ? resolvedScaffoldDir : undefined,
      result.outDir
    )

    // Read every scaffold feature once, here, so a malformed value fails at
    // load rather than downstream where it has already been coerced into
    // something plausible.
    //
    // An explicit `path` is written onto the feature's output field before the
    // derivations below run. Each of those is guarded by `!result.<field>`, so
    // setting it here wins and the pikkuDir-derived default is skipped.
    const SCAFFOLD_OUTPUT_FIELDS: Record<string, string> = {
      rpc: 'publicRpcFile',
      analytics: 'analyticsFile',
      cors: 'corsFile',
      featureFlags: 'featureFlagsFile',
      attention: 'attentionFunctionsFile',
      otlpRuns: 'otlpRunsFile',
      incidents: 'incidentsFile',
      messaging: 'messagingFile',
      agent: 'publicAgentFile',
      admin: 'adminFunctionsFile',
      scenarios: 'scenariosFunctionsFile',
      virtualUser: 'virtualUserFunctionsFile',
      workflow: 'workflowRoutesFile',
      events: 'eventsChannelFile',
      meshRpc: 'meshRpcWorkersFile',
      remoteJobs: 'remoteJobsFile',
    }
    const scaffoldBlock = result.scaffold as
      Record<string, PikkuScaffoldFeature> | undefined
    for (const [feature, outputField] of Object.entries(
      SCAFFOLD_OUTPUT_FIELDS
    )) {
      const resolved = resolveScaffoldFeature(feature, scaffoldBlock?.[feature])
      if (!resolved.enabled || !resolved.path) continue
      ;(result as unknown as Record<string, unknown>)[outputField] = isAbsolute(
        resolved.path
      )
        ? resolved.path
        : join(result.rootDir, resolved.path)
    }

    if (result.scaffold?.meshRpc && !result.meshRpcWorkersFile) {
      result.meshRpcWorkersFile = join(
        resolvedScaffoldDir,
        'rpc',
        'rpc-mesh.gen.ts'
      )
    }
    if (result.scaffold?.meshRpc && !result.meshRpcSchemasFile) {
      result.meshRpcSchemasFile = join(
        resolvedScaffoldDir,
        'rpc',
        'rpc-mesh.schemas.gen.ts'
      )
    }
    if (result.scaffold?.flow && !result.flowWiringsFile) {
      result.flowWiringsFile = join(
        resolvedScaffoldDir,
        'flow',
        'flow.wirings.gen.ts'
      )
    }
    if (result.scaffold?.webhook && !result.webhookWorkersFile) {
      result.webhookWorkersFile = join(
        resolvedScaffoldDir,
        'webhook',
        'webhook.gen.ts'
      )
    }
    if (result.scaffold?.webhook && !result.webhookSchemasFile) {
      result.webhookSchemasFile = join(
        resolvedScaffoldDir,
        'webhook',
        'webhook.schemas.gen.ts'
      )
    }
    if (result.scaffold?.remoteJobs && !result.remoteJobsFile) {
      result.remoteJobsFile = join(
        resolvedScaffoldDir,
        'remote-jobs',
        'remote-jobs.gen.ts'
      )
    }
    if (result.scaffold?.workflow && !result.workflowRoutesFile) {
      result.workflowRoutesFile = join(
        resolvedScaffoldDir,
        'workflow',
        'workflow-routes.gen.ts'
      )
    }
    if (result.scaffold?.workflow && !result.workflowRoutesSchemasFile) {
      result.workflowRoutesSchemasFile = join(
        resolvedScaffoldDir,
        'workflow',
        'workflow-routes.schemas.gen.ts'
      )
    }
    if (result.scaffold?.analytics && !result.analyticsFile) {
      result.analyticsFile = join(
        resolvedScaffoldDir,
        'analytics',
        'analytics.gen.ts'
      )
    }
    if (result.scaffold?.cors && !result.corsFile) {
      result.corsFile = join(resolvedScaffoldDir, 'cors', 'cors.gen.ts')
    }
    // The origins helper sits beside the middleware when there is one, and is
    // also wanted by the analytics origin lock on its own, so it is derived
    // from either. Never settable: the generated imports reach it as a sibling.
    const analyticsOriginLock =
      analyticsOriginLockEnabled(result.scaffold) &&
      Boolean(result.analyticsFile)
    if (
      (resolveScaffoldFeature('cors', result.scaffold?.cors).enabled ||
        analyticsOriginLock) &&
      !result.corsOriginsFile
    ) {
      result.corsOriginsFile = join(
        result.corsFile
          ? dirname(result.corsFile)
          : join(resolvedScaffoldDir, 'cors'),
        'cors-origins.gen.ts'
      )
    }
    if (result.scaffold?.analytics && result.analyticsFile) {
      result.analyticsOriginFile = join(
        dirname(result.analyticsFile),
        'analytics-origin.gen.ts'
      )
    }
    if (result.scaffold?.attention && !result.attentionFunctionsFile) {
      result.attentionFunctionsFile = join(
        resolvedScaffoldDir,
        'attention',
        'attention.gen.ts'
      )
    }
    // Beside the functions: the generated import reaches it as a sibling.
    if (result.scaffold?.attention && result.attentionFunctionsFile) {
      result.attentionSchemasFile = join(
        dirname(result.attentionFunctionsFile),
        'attention.schemas.gen.ts'
      )
    }
    if (result.scaffold?.featureFlags && !result.featureFlagsFile) {
      result.featureFlagsFile = join(
        resolvedScaffoldDir,
        'feature-flags',
        'feature-flags.gen.ts'
      )
    }
    if (result.scaffold?.incidents && !result.incidentsFile) {
      result.incidentsFile = join(
        resolvedScaffoldDir,
        'incidents',
        'incidents.gen.ts'
      )
    }
    if (result.scaffold?.messaging && !result.messagingFile) {
      result.messagingFile = join(
        resolvedScaffoldDir,
        'messaging',
        'messaging.gen.ts'
      )
    }
    if (result.scaffold?.otlpRuns && !result.otlpRunsFile) {
      result.otlpRunsFile = join(
        resolvedScaffoldDir,
        'otlp',
        'otlp-runs.gen.ts'
      )
    }
    if (result.scaffold?.rpc && !result.publicRpcFile) {
      result.publicRpcFile = join(
        resolvedScaffoldDir,
        'rpc',
        'rpc-public.gen.ts'
      )
    }
    if (result.scaffold?.rpc && !result.publicRpcSchemasFile) {
      result.publicRpcSchemasFile = join(
        resolvedScaffoldDir,
        'rpc',
        'rpc-public.schemas.gen.ts'
      )
    }
    if (result.scaffold?.agent && !result.publicAgentFile) {
      result.publicAgentFile = join(
        resolvedScaffoldDir,
        'agent',
        'agent.gen.ts'
      )
    }
    if (result.scaffold?.agent && !result.publicAgentSchemasFile) {
      result.publicAgentSchemasFile = join(
        resolvedScaffoldDir,
        'agent',
        'agent.schemas.gen.ts'
      )
    }
    if (result.scaffold?.admin && !result.adminFunctionsFile) {
      result.adminFunctionsFile = join(
        resolvedScaffoldDir,
        'admin',
        'admin.gen.ts'
      )
    }
    if (result.scaffold?.virtualUser && !result.virtualUserFunctionsFile) {
      result.virtualUserFunctionsFile = join(
        resolvedScaffoldDir,
        'virtual-user',
        'virtual-user.gen.ts'
      )
    }
    if (result.scaffold?.virtualUser && !result.virtualUserSchemasFile) {
      result.virtualUserSchemasFile = join(
        resolvedScaffoldDir,
        'virtual-user',
        'virtual-user.schemas.gen.ts'
      )
    }
    if (result.scaffold?.scenarios && !result.scenariosFunctionsFile) {
      result.scenariosFunctionsFile = join(
        resolvedScaffoldDir,
        'scenarios',
        'scenarios.gen.ts'
      )
    }
    if (result.scaffold?.scenarios && !result.scenariosSchemasFile) {
      result.scenariosSchemasFile = join(
        resolvedScaffoldDir,
        'scenarios',
        'scenarios.schemas.gen.ts'
      )
    }
    if (!result.authFile) {
      result.authFile = join(resolvedScaffoldDir, 'auth', 'auth.gen.ts')
    }
    if (!result.authTypesFile) {
      result.authTypesFile = join(result.outDir, 'auth', 'auth.types.ts')
    }
    if (!result.authMetaJsonFile) {
      result.authMetaJsonFile = join(
        result.outDir,
        'auth',
        'pikku-auth-meta.gen.json'
      )
    }
    if (result.scaffold?.events && !result.eventsChannelFile) {
      result.eventsChannelFile = join(
        resolvedScaffoldDir,
        'realtime',
        'events.gen.ts'
      )
    }
    if (result.scaffold?.events && !result.eventsSchemasFile) {
      result.eventsSchemasFile = join(
        resolvedScaffoldDir,
        'realtime',
        'events.schemas.gen.ts'
      )
    }
    const triggerDir = join(result.outDir, 'trigger')
    if (!result.triggersTypesFile) {
      result.triggersTypesFile = join(triggerDir, 'pikku-trigger-types.gen.ts')
    }
    if (!result.triggersWiringFile) {
      result.triggersWiringFile = join(
        triggerDir,
        'pikku-trigger-wirings.gen.ts'
      )
    }
    if (!result.triggersWiringMetaFile) {
      result.triggersWiringMetaFile = join(
        triggerDir,
        'pikku-trigger-wirings-meta.gen.ts'
      )
    }
    if (!result.triggersWiringMetaJsonFile) {
      result.triggersWiringMetaJsonFile = join(
        triggerDir,
        'pikku-trigger-wirings-meta.gen.json'
      )
    }
    if (!result.triggerSourcesMetaFile) {
      result.triggerSourcesMetaFile = join(
        triggerDir,
        'pikku-trigger-sources-meta.gen.ts'
      )
    }
    if (!result.triggerSourcesMetaJsonFile) {
      result.triggerSourcesMetaJsonFile = join(
        triggerDir,
        'pikku-trigger-sources-meta.gen.json'
      )
    }
    if (!result.triggerDeclarationsMetaJsonFile) {
      result.triggerDeclarationsMetaJsonFile = join(
        triggerDir,
        'pikku-trigger-declarations-meta-verbose.gen.json'
      )
    }

    // Scheduler
    if (!result.schedulersWiringFile) {
      result.schedulersWiringFile = join(
        schedulerDir,
        'pikku-schedulers-wirings.gen.ts'
      )
    }
    if (!result.schedulersWiringMetaFile) {
      result.schedulersWiringMetaFile = join(
        schedulerDir,
        'pikku-schedulers-wirings-meta.gen.ts'
      )
    }
    if (!result.schedulersWiringMetaJsonFile) {
      result.schedulersWiringMetaJsonFile = join(
        schedulerDir,
        'pikku-schedulers-wirings-meta.gen.json'
      )
    }
    if (!result.schedulersTypesFile) {
      result.schedulersTypesFile = join(
        schedulerDir,
        'pikku-scheduler-types.gen.ts'
      )
    }

    // Queue
    if (!result.queueWorkersWiringFile) {
      result.queueWorkersWiringFile = join(
        queueDir,
        'pikku-queue-workers-wirings.gen.ts'
      )
    }
    if (!result.queueWorkersWiringMetaFile) {
      result.queueWorkersWiringMetaFile = join(
        queueDir,
        'pikku-queue-workers-wirings-meta.gen.ts'
      )
    }
    if (!result.queueWorkersWiringMetaJsonFile) {
      result.queueWorkersWiringMetaJsonFile = join(
        queueDir,
        'pikku-queue-workers-wirings-meta.gen.json'
      )
    }
    if (!result.queueMapDeclarationFile) {
      result.queueMapDeclarationFile = join(
        queueDir,
        'pikku-queue-workers-wirings-map.gen.d.ts'
      )
    }
    if (!result.queueTypesFile) {
      result.queueTypesFile = join(queueDir, 'pikku-queue-types.gen.ts')
    }

    // Workflows
    if (!result.workflowsWiringFile) {
      result.workflowsWiringFile = join(
        workflowDir,
        'pikku-workflow-wirings.gen.ts'
      )
    }
    if (!result.workflowsWiringMetaFile) {
      result.workflowsWiringMetaFile = join(
        workflowDir,
        'pikku-workflow-wirings-meta.gen.ts'
      )
    }
    if (!result.workflowsWorkersFile) {
      result.workflowsWorkersFile = join(
        workflowDir,
        'pikku-workflow-workers.gen.ts'
      )
    }
    if (!result.workflowMapDeclarationFile) {
      result.workflowMapDeclarationFile = join(
        workflowDir,
        'pikku-workflow-map.gen.d.ts'
      )
    }
    if (!result.scenarioStepMapDeclarationFile) {
      result.scenarioStepMapDeclarationFile = join(
        workflowDir,
        'pikku-scenario-step-map.gen.d.ts'
      )
    }
    if (!result.workflowTypesFile) {
      result.workflowTypesFile = join(
        workflowDir,
        'pikku-workflow-types.gen.ts'
      )
    }

    // Workflow meta directory (individual JSON files for each workflow)
    if (!result.workflowMetaDir) {
      result.workflowMetaDir = join(workflowDir, 'meta')
    }

    // Scenarios
    const scenarioDir = join(result.outDir, 'scenarios')
    if (!result.scenarioTypesFile) {
      result.scenarioTypesFile = join(
        scenarioDir,
        'pikku-scenario-types.gen.ts'
      )
    }
    // The virtual users a scenario drives. Sat under `workflow/` beside a different
    // file of the same name — `scopes/pikku-virtual-users.gen.ts` declares virtual users,
    // this one types them at runtime — which made the pair impossible to tell
    // apart by import path.
    if (!result.virtualUsersWiringFile) {
      result.virtualUsersWiringFile = join(
        scenarioDir,
        'pikku-virtual-users.gen.ts'
      )
    }
    if (!result.scenarioStepsFile) {
      result.scenarioStepsFile = join(
        scenarioDir,
        'pikku-scenario-functions.gen.ts'
      )
    }
    if (!result.scenarioStepsMetaFile) {
      result.scenarioStepsMetaFile = join(
        scenarioDir,
        'pikku-scenario-functions-meta.gen.ts'
      )
    }
    if (!result.scenarioStepsMetaJsonFile) {
      result.scenarioStepsMetaJsonFile = join(
        scenarioDir,
        'pikku-scenario-functions-meta.gen.json'
      )
    }
    if (!result.scenarioWiringsFile) {
      result.scenarioWiringsFile = join(
        scenarioDir,
        'pikku-scenario-wirings.gen.ts'
      )
    }
    if (!result.scenarioWiringsMetaFile) {
      result.scenarioWiringsMetaFile = join(
        scenarioDir,
        'pikku-scenario-wirings-meta.gen.ts'
      )
    }
    if (!result.scenarioMetaDir) {
      result.scenarioMetaDir = join(scenarioDir, 'meta')
    }
    // Schemas only a scenario or a step validates against. They live here rather
    // than in `schemaDirectory` because the app's `register.gen.ts` is imported
    // by every deployed bundle, and a test-only schema has no business in one.
    if (!result.scenarioSchemaDirectory) {
      result.scenarioSchemaDirectory = join(scenarioDir, 'schemas')
    }
    if (!result.scenarioBootstrapFile) {
      result.scenarioBootstrapFile = join(
        result.outDir,
        'pikku-bootstrap-scenarios.gen.ts'
      )
    }

    // Services
    if (!result.servicesFile) {
      result.servicesFile = join(result.outDir, 'pikku-services.gen.ts')
    }
    // The services a local CLI entrypoint boots on top of the app's own, beside
    // the services file whose requirements gate them.
    if (!result.localServicesFile) {
      result.localServicesFile = join(
        result.outDir,
        'pikku-local-services.gen.ts'
      )
    }

    // Middleware
    if (!result.middlewareFile) {
      result.middlewareFile = join(middlewareDir, 'pikku-middleware.gen.ts')
    }
    if (!result.middlewareGroupsMetaJsonFile) {
      result.middlewareGroupsMetaJsonFile = join(
        middlewareDir,
        'pikku-middleware-groups-meta.gen.json'
      )
    }

    // Permissions
    const permissionsDir = join(result.outDir, 'permissions')
    if (!result.permissionsFile) {
      result.permissionsFile = join(permissionsDir, 'pikku-permissions.gen.ts')
    }
    if (!result.permissionsGroupsMetaJsonFile) {
      result.permissionsGroupsMetaJsonFile = join(
        permissionsDir,
        'pikku-permissions-groups-meta.gen.json'
      )
    }

    // Bootstrap files
    if (!result.bootstrapFile) {
      result.bootstrapFile = join(result.outDir, 'pikku-bootstrap.gen.ts')
    }

    // MCP
    if (!result.mcpWiringsMetaFile) {
      result.mcpWiringsMetaFile = join(mcpDir, 'pikku-mcp-wirings-meta.gen.ts')
    }
    if (!result.mcpWiringsMetaJsonFile) {
      result.mcpWiringsMetaJsonFile = join(
        mcpDir,
        'pikku-mcp-wirings-meta.gen.json'
      )
    }
    if (!result.mcpWiringsFile) {
      result.mcpWiringsFile = join(mcpDir, 'pikku-mcp-wirings.gen.ts')
    }
    if (!result.mcpTypesFile) {
      result.mcpTypesFile = join(mcpDir, 'pikku-mcp-types.gen.ts')
    }
    if (!result.mcpJsonFile) {
      result.mcpJsonFile = join(mcpDir, 'mcp.gen.json')
    }

    // AI Agent
    const agentDir = join(result.outDir, 'agent')
    if (!result.agentWiringsFile) {
      result.agentWiringsFile = join(agentDir, 'pikku-agent-wirings.gen.ts')
    }
    if (!result.agentWiringMetaFile) {
      result.agentWiringMetaFile = join(
        agentDir,
        'pikku-agent-wirings-meta.gen.ts'
      )
    }
    if (!result.agentWiringMetaJsonFile) {
      result.agentWiringMetaJsonFile = join(
        agentDir,
        'pikku-agent-wirings-meta.gen.json'
      )
    }
    if (!result.modelAliasesFile) {
      result.modelAliasesFile = join(agentDir, 'pikku-model-aliases.gen.ts')
    }
    if (!result.agentTypesFile) {
      result.agentTypesFile = join(agentDir, 'pikku-agent-types.gen.ts')
    }
    if (!result.agentMapDeclarationFile) {
      result.agentMapDeclarationFile = join(
        agentDir,
        'pikku-agent-map.gen.d.ts'
      )
    }

    // AI Scorer — the same directory as agents: a scorer exists to grade one.
    if (!result.scorerWiringsFile) {
      result.scorerWiringsFile = join(agentDir, 'pikku-scorer-wirings.gen.ts')
    }
    if (!result.scorerWiringMetaFile) {
      result.scorerWiringMetaFile = join(
        agentDir,
        'pikku-scorer-wirings-meta.gen.ts'
      )
    }
    if (!result.scorerWiringMetaJsonFile) {
      result.scorerWiringMetaJsonFile = join(
        agentDir,
        'pikku-scorer-wirings-meta.gen.json'
      )
    }
    if (!result.scorerNamesDeclarationFile) {
      result.scorerNamesDeclarationFile = join(
        agentDir,
        'pikku-scorer-names.gen.d.ts'
      )
    }

    // Attention funcs
    const attentionDir = join(result.outDir, 'attention')
    if (!result.attentionFuncWiringsFile) {
      result.attentionFuncWiringsFile = join(
        attentionDir,
        'pikku-attention-func-wirings.gen.ts'
      )
    }
    if (!result.attentionFuncMetaFile) {
      result.attentionFuncMetaFile = join(
        attentionDir,
        'pikku-attention-func-wirings-meta.gen.ts'
      )
    }
    if (!result.attentionTypesFile) {
      result.attentionTypesFile = join(
        attentionDir,
        'pikku-attention-types.gen.ts'
      )
    }
    if (!result.attentionFuncMetaJsonFile) {
      result.attentionFuncMetaJsonFile = join(
        attentionDir,
        'pikku-attention-func-wirings-meta.gen.json'
      )
    }

    // Checks
    const checkDir = join(result.outDir, 'check')
    if (!result.checkTypesFile) {
      result.checkTypesFile = join(checkDir, 'pikku-check-types.gen.ts')
    }
    if (!result.checksMetaJsonFile) {
      result.checksMetaJsonFile = join(checkDir, 'pikku-checks-meta.gen.json')
    }

    // Harness — its own directory: nothing in it is part of the app.
    const harnessDir = join(result.outDir, 'harness')
    if (!result.harnessMetaJsonFile) {
      result.harnessMetaJsonFile = join(
        harnessDir,
        'pikku-harness-meta.gen.json'
      )
    }
    if (!result.harnessGateNamesFile) {
      result.harnessGateNamesFile = join(
        harnessDir,
        'pikku-harness-gate-names.gen.ts'
      )
    }

    // CLI
    if (!result.cliWiringsFile) {
      result.cliWiringsFile = join(cliDir, 'pikku-cli-wirings.gen.ts')
    }
    if (!result.cliWiringMetaFile) {
      result.cliWiringMetaFile = join(cliDir, 'pikku-cli-wirings-meta.gen.ts')
    }
    if (!result.cliWiringMetaJsonFile) {
      result.cliWiringMetaJsonFile = join(
        cliDir,
        'pikku-cli-wirings-meta.gen.json'
      )
    }
    if (!result.cliContractsMetaJsonFile) {
      result.cliContractsMetaJsonFile = join(
        cliDir,
        'pikku-cli-contracts-meta.gen.json'
      )
    }
    if (!result.cliContractsMetaFile) {
      result.cliContractsMetaFile = join(
        cliDir,
        'pikku-cli-contracts-meta.gen.ts'
      )
    }
    if (!result.cliBootstrapFile) {
      result.cliBootstrapFile = join(cliDir, 'pikku-cli-bootstrap.gen.ts')
    }
    if (!result.cliTypesFile) {
      result.cliTypesFile = join(cliDir, 'pikku-cli-types.gen.ts')
    }

    const consoleDir = join(result.outDir, 'console')
    if (!result.addonMetaJsonFile) {
      result.addonMetaJsonFile = join(consoleDir, 'pikku-addon-meta.gen.json')
    }

    const addonDir = join(result.outDir, 'addon')
    if (!result.packageFile) {
      result.packageFile = join(
        result.addon ? result.outDir : addonDir,
        'pikku-package.gen.ts'
      )
    }
    if (!result.addonTypesFile) {
      result.addonTypesFile = join(addonDir, 'pikku-addon-types.gen.ts')
    }
    const errorDir = join(result.outDir, 'error')
    if (!result.errorTypesFile) {
      result.errorTypesFile = join(errorDir, 'pikku-error-types.gen.ts')
    }

    // Secrets (typed wrapper for SecretService)
    const secretsDir = join(result.outDir, 'secrets')
    if (!result.secretTypesFile) {
      result.secretTypesFile = join(secretsDir, 'pikku-secret-types.gen.ts')
    }
    if (!result.secretsFile) {
      result.secretsFile = join(secretsDir, 'pikku-secrets.gen.ts')
    }
    if (!result.secretsMetaJsonFile) {
      result.secretsMetaJsonFile = join(
        secretsDir,
        'pikku-secrets-meta.gen.json'
      )
    }

    // Key pairs (defineKeyPair + generated KeyPairsMap)
    const keyPairsDir = join(result.outDir, 'keypairs')
    if (!result.keyPairTypesFile) {
      result.keyPairTypesFile = join(keyPairsDir, 'pikku-keypair-types.gen.ts')
    }
    if (!result.keyPairsFile) {
      result.keyPairsFile = join(keyPairsDir, 'pikku-keypairs.gen.ts')
    }
    if (!result.keyPairsMetaJsonFile) {
      result.keyPairsMetaJsonFile = join(
        keyPairsDir,
        'pikku-keypairs-meta.gen.json'
      )
    }

    // Credentials (typed wrapper for CredentialService)
    const credentialsDir = join(result.outDir, 'credentials')
    if (!result.credentialsFile) {
      result.credentialsFile = join(credentialsDir, 'pikku-credentials.gen.ts')
    }
    if (!result.credentialsMetaJsonFile) {
      result.credentialsMetaJsonFile = join(
        credentialsDir,
        'pikku-credentials-meta.gen.json'
      )
    }

    // Analytics definer leaf. Written whatever `scaffold.analytics` says: the
    // declaration is how a project names what it measures, and the scaffold
    // only decides whether an ingest wire is generated for it.
    if (!result.utilsTypesFile) {
      result.utilsTypesFile = join(
        result.outDir,
        'utils',
        'pikku-utils-types.gen.ts'
      )
    }

    if (!result.analyticsTypesFile) {
      result.analyticsTypesFile = join(
        result.outDir,
        'analytics',
        'pikku-analytics-types.gen.ts'
      )
    }

    // The declared events: the JSON for the console's catalog, and the module
    // the bootstrap imports to register their names in runtime state. Written
    // on the same terms as the definer leaf and for the same reason: what a
    // project measures is readable whether or not an ingest wire was scaffolded
    // for it.
    if (!result.analyticsMetaJsonFile) {
      result.analyticsMetaJsonFile = join(
        result.outDir,
        'analytics',
        'pikku-analytics-meta.gen.json'
      )
    }
    if (!result.analyticsMetaFile) {
      result.analyticsMetaFile = join(
        result.outDir,
        'analytics',
        'pikku-analytics-meta.gen.ts'
      )
    }

    // Scopes (ScopeId union + declared scope set)
    const scopesDir = join(result.outDir, 'scopes')
    if (!result.scopeTypesFile) {
      result.scopeTypesFile = join(scopesDir, 'pikku-scope-types.gen.ts')
    }
    if (!result.scopesFile) {
      result.scopesFile = join(scopesDir, 'pikku-scopes.gen.ts')
    }
    if (!result.scopesMetaJsonFile) {
      result.scopesMetaJsonFile = join(scopesDir, 'pikku-scopes-meta.gen.json')
    }

    // System roles (SystemRoleName union + declared role set). Kept beside the
    // scopes they are composed from — a role is unreadable without them.
    if (!result.rolesFile) {
      result.rolesFile = join(scopesDir, 'pikku-roles.gen.ts')
    }
    if (!result.rolesMetaJsonFile) {
      result.rolesMetaJsonFile = join(scopesDir, 'pikku-roles-meta.gen.json')
    }

    // Feature flags. Beside the scopes their `anyOf` names, for the same reason
    // roles sit there: a flag is unreadable without them.
    if (!result.flagsFile) {
      result.flagsFile = join(scopesDir, 'pikku-flags.gen.ts')
    }
    if (!result.flagsManifestFile) {
      result.flagsManifestFile = join(scopesDir, 'pikku-flags-manifest.gen.ts')
    }
    if (!result.flagsMetaJsonFile) {
      result.flagsMetaJsonFile = join(scopesDir, 'pikku-flags-meta.gen.json')
    }

    // Addon screens, when the package declares any. Their own directory:
    // the host imports the screens file and the meta is published beside it.
    const screensDir = join(result.outDir, 'screens')
    if (!result.screensMetaJsonFile) {
      result.screensMetaJsonFile = join(
        screensDir,
        'pikku-screens-meta.gen.json'
      )
    }
    if (!result.screensFile) {
      result.screensFile = join(screensDir, 'pikku-screens.gen.ts')
    }
    // A package's definePlugin, an addon's or the main app's, typed against its
    // functions and message keys, reached as #pikku/screens.
    if (!result.pluginTypesFile) {
      result.pluginTypesFile = join(screensDir, 'pikku-plugin-types.gen.ts')
    }
    if (!result.installedAddonsFile) {
      result.installedAddonsFile = join(
        screensDir,
        'pikku-installed-addons.gen.ts'
      )
    }
    if (!result.addonRolesFile) {
      result.addonRolesFile = join(screensDir, 'pikku-addon-roles.gen.ts')
    }

    // Virtual users. Beside the roles they are checked against, for the same reason
    // roles sit beside their scopes.
    if (!result.virtualUsersFile) {
      result.virtualUsersFile = join(scopesDir, 'pikku-virtual-users.gen.ts')
    }
    if (!result.virtualUsersMetaJsonFile) {
      result.virtualUsersMetaJsonFile = join(
        scopesDir,
        'pikku-virtual-users-meta.gen.json'
      )
    }

    // Variables (typed wrapper for VariablesService)
    const variablesDir = join(result.outDir, 'variables')
    if (!result.variableTypesFile) {
      result.variableTypesFile = join(
        variablesDir,
        'pikku-variable-types.gen.ts'
      )
    }
    if (!result.variablesFile) {
      result.variablesFile = join(variablesDir, 'pikku-variables.gen.ts')
    }
    if (!result.variablesMetaJsonFile) {
      result.variablesMetaJsonFile = join(
        variablesDir,
        'pikku-variables-meta.gen.json'
      )
    }

    // Caches (typed wrapper for CacheService)
    const cachesDir = join(result.outDir, 'caches')
    if (!result.cachesFile) {
      result.cachesFile = join(cachesDir, 'pikku-caches.gen.ts')
    }
    if (!result.cachesMetaJsonFile) {
      result.cachesMetaJsonFile = join(cachesDir, 'pikku-caches-meta.gen.json')
    }

    const webhooksDir = join(result.outDir, 'webhooks')
    if (!result.outgoingWebhooksFile) {
      result.outgoingWebhooksFile = join(
        webhooksDir,
        'pikku-outgoing-webhooks.gen.ts'
      )
    }
    if (!result.outgoingWebhooksMetaJsonFile) {
      result.outgoingWebhooksMetaJsonFile = join(
        webhooksDir,
        'pikku-outgoing-webhooks-meta.gen.json'
      )
    }
    if (!result.webhookSourcesFile) {
      result.webhookSourcesFile = join(
        webhooksDir,
        'pikku-webhook-sources.gen.ts'
      )
    }
    if (!result.webhookSourcesLifecycleFile) {
      result.webhookSourcesLifecycleFile = join(
        webhooksDir,
        'pikku-webhook-sources-lifecycle.gen.ts'
      )
    }
    if (!result.webhookSourcesMetaFile) {
      result.webhookSourcesMetaFile = join(
        webhooksDir,
        'pikku-webhook-sources-meta.gen.ts'
      )
    }
    if (!result.webhookSourcesMetaJsonFile) {
      result.webhookSourcesMetaJsonFile = join(
        webhooksDir,
        'pikku-webhook-sources-meta.gen.json'
      )
    }

    result.globalHTTPPrefix = result.globalHTTPPrefix
      ? result.globalHTTPPrefix.replace(/\/+$/, '')
      : ''

    if (requiredFields.length > 0) {
      validateCLIConfig(result, requiredFields)
    }

    for (const objectKey of Object.keys(result)) {
      if (
        objectKey.endsWith('File') ||
        objectKey.endsWith('Directory') ||
        objectKey.endsWith('Dir')
      ) {
        // Only normalize string values to avoid corrupting nested objects
        if (result[objectKey] && typeof result[objectKey] === 'string') {
          if (!isAbsolute(result[objectKey])) {
            result[objectKey] = join(result.rootDir, result[objectKey])
          }
        }
      }
    }

    for (const section of ['dev', 'deploy'] as const) {
      const value = (result as Record<string, any>)[section]
      if (value && typeof value === 'object' && 'contributors' in value) {
        throw new PikkuCLIConfigError(
          `${section}.contributors is no longer read — remove it from ${result.configDir}/pikku.config.json. Create the service in pikkuServices, or return it from the host's platform services module; see docs/MIGRATION.md`
        )
      }
    }

    // Resolve clientFiles paths relative to configDir
    if (result.clientFiles) {
      if ('startServerFnsFile' in result.clientFiles) {
        throw new PikkuCLIConfigError(
          `clientFiles.startServerFnsFile is now clientFiles.tanstackStartFile — rename it in ${result.configDir}/pikku.config.json`
        )
      }
      for (const key of CLIENT_FILE_KEYS) {
        const val = result.clientFiles[key]
        if (val && typeof val === 'string' && !isAbsolute(val)) {
          result.clientFiles[key] = join(result.configDir, val)
        }
      }
    }

    if (result.frontends) {
      result.frontends = resolveFrontends(result.frontends, result.configDir)
    }

    if (result.authFile && !isAbsolute(result.authFile)) {
      result.authFile = join(result.configDir, result.authFile)
    }

    if (result.authTypesFile && !isAbsolute(result.authTypesFile)) {
      result.authTypesFile = join(result.configDir, result.authTypesFile)
    }

    // The main package's pass type-checks against the tsconfig that includes
    // its own `.pikku`, which is the main package's tsconfig.json when it has one.
    if (mainPass && existsSync(join(mainPass.mainDir, 'tsconfig.json'))) {
      result.tsconfig = join(mainPass.mainDir, 'tsconfig.json')
    }
    result.tsconfig ??= 'tsconfig.json'
    if (!isAbsolute(result.tsconfig)) {
      result.tsconfig = join(result.rootDir, result.tsconfig)
    }

    assertMetaLocaleNotSpelledLocale(
      result as unknown as Record<string, unknown>
    )
    result.metaLocale = normalizeMetaLocale(result.metaLocale)

    assertSchemaDirectoriesAreDistinct(result)

    if (result.addon) {
      const packageJsonPath = join(result.rootDir, 'package.json')
      try {
        const packageJsonContent = await readFile(packageJsonPath, 'utf-8')
        const packageJson = JSON.parse(packageJsonContent)

        if (
          !packageJson.name ||
          typeof packageJson.name !== 'string' ||
          packageJson.name.trim() === ''
        ) {
          throw new Error(
            `package.json at ${packageJsonPath} is missing a valid "name" field`
          )
        }

        result.addonName = packageJson.name
      } catch (e: any) {
        throw new Error(
          `addon is true but could not read or parse package.json at ${packageJsonPath}: ${e.message}`
        )
      }
    }

    return result
  } catch (e: any) {
    // A config that parsed but is contradictory is not a missing config, and
    // saying so sends the reader looking for the wrong problem.
    if (e instanceof PikkuCLIConfigError) {
      throw e
    }
    logger.error(e)
    // The file was found and read; it is the loading that failed. Reporting
    // that as "not found" sends the reader hunting for a file that is there.
    throw new Error(`Failed to load config file: ${configFile}`)
  }
}

export const validateCLIConfig = (
  cliConfig: PikkuCLIConfig,
  required: Array<keyof PikkuCLIConfig>
) => {
  let errors: string[] = []
  for (const key of required) {
    if (!cliConfig[key]) {
      errors.push(key)
    }
  }

  if (errors.length > 0) {
    throw new Error(
      `${errors.join(', ')} ${errors.length === 1 ? 'is' : 'are'} required in pikku.config.json`
    )
  }
}
