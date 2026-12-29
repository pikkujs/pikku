/**
 * Shared build pipeline for deploy plan and apply.
 *
 * Runs: analyze → per-unit codegen → entry generation → bundle → configs
 * Outputs everything to .deploy/<provider>/ without deploying.
 */

import type { DeclaredSchema } from '@pikku/kysely/update'
import { join, relative } from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { cp, mkdir, rm, writeFile, copyFile } from 'node:fs/promises'
import type { InspectorState } from '@pikku/inspector'
import { PikkuError } from '@pikku/core/errors'
import type { MessagingMeta } from '@pikku/core/messaging'

import {
  analyzeDeployment,
  serverlessSseRoutes,
  unroutedHttpWirings,
  unservedMessaging,
} from './analyzer/index.js'
import type { GroupingConfig } from './analyzer/index.js'
import { withoutScenarios } from '../functions/wirings/scenarios/scenario-partition.js'
import type { DeploymentManifest, HttpRouteInfo } from '@pikku/deploy'
import {
  collectFilterNames,
  generatePerUnitCodegen,
} from './codegen/per-unit-codegen.js'
import { materializeFrontend } from './frontend-assets.js'
import { stageSqliteExtensions } from './sqlite-extension-assets.js'
import {
  parseBunCompileTarget,
  type SqliteBuildTarget,
} from '../functions/db/sqlite/sqlite-library.js'
import { stageEmbeddedFiles } from './embedded-assets.js'
import {
  assertFrontendBuilt,
  assertSsrFrontendBuilt,
} from '../utils/frontend.js'
import type { Bundler } from './bundler/bundler.interface.js'
import { getDeadGenFilePatterns } from './bundler/bundler.js'
import { verifyUnitsRuntime } from './runtime-verifier.js'
import { readCoercionMap } from '../functions/db/db-codegen.js'
import type { BundleResult } from './bundler/types.js'
import type { EntryGenerationContext, ProviderAdapter } from '@pikku/deploy'
import {
  readUnitRequiredServices,
  assertProviderTakesPlatformServices,
  prepareUnitPlatformServices,
} from './platform-services.js'
import { detectDatabaseDialect } from '../utils/database-dialect.js'
import {
  generateServerEntrySource,
  SERVER_DOCKERFILE,
  SERVER_DOCKERIGNORE,
} from './server-entry.js'

export interface BuildLogger {
  info(msg: string): void
  warn(msg: string): void
  error(msg: string): void
  debug(msg: string): void
}

type UnservedMessaging = Pick<MessagingMeta[string], 'name' | 'type' | 'route'>

export interface BuildPipelineResult {
  manifest: DeploymentManifest
  providerDir: string
  deploymentManifestPath: string
  infraPath: string | null
  projectId: string
  bundled: BundleResult[]
  bundleErrors: Array<{ unitName: string; error: string }>
  codegenErrors: Array<{ unitName: string; error: string }>
  unroutedWirings: HttpRouteInfo[]
  /** Inbound messaging registrations that require a standalone deployment. */
  unservedMessaging: UnservedMessaging[]
}

/**
 * A unit that failed codegen or bundling is an expected build outcome (the
 * gate did its job) — a PikkuError makes the runner log the message alone,
 * without a stack trace.
 */
export class PikkuDeployBuildFailedError extends PikkuError {}

/**
 * Ship every engine's SQL migrations beside the plan, whichever provider built
 * it, so whatever applies them can pick by the target database. Dev seeds stay
 * behind: they are local data, never production.
 */
export async function stageMigrations(
  projectDir: string,
  providerDir: string
): Promise<void> {
  const dbDir = join(projectDir, 'db')
  for (const engine of ['sqlite', 'postgres']) {
    const target = join(providerDir, 'db', engine)
    await rm(target, { recursive: true, force: true })
    await rm(join(providerDir, 'db', `${engine}-dev-seed.sql`), { force: true })
    const source = join(dbDir, engine)
    if (!existsSync(source)) continue
    await mkdir(target, { recursive: true })
    for (const file of readdirSync(source)) {
      if (file.endsWith('.sql') && !file.endsWith('-dev-seed.sql')) {
        await cp(join(source, file), join(target, file))
      }
    }
  }
}

/**
 * The message for a build that produced an incomplete artifact, or `null`
 * when every unit was generated and bundled.
 */
export function describeBuildFailure(
  result: Pick<
    BuildPipelineResult,
    'bundleErrors' | 'codegenErrors' | 'unroutedWirings' | 'unservedMessaging'
  >
): string | null {
  const failures = [
    ...result.codegenErrors.map((e) => `codegen ${e.unitName}: ${e.error}`),
    ...result.bundleErrors.map((e) => `bundle ${e.unitName}: ${e.error}`),
  ]
  const unrouted = result.unroutedWirings ?? []
  const messaging = result.unservedMessaging ?? []
  if (
    failures.length === 0 &&
    unrouted.length === 0 &&
    messaging.length === 0
  ) {
    return null
  }
  const parts: string[] = []
  if (failures.length > 0) {
    parts.push(
      `Deploy build failed — ${failures.length} unit(s) did not build:\n  ${failures.join('\n  ')}`
    )
  }
  if (unrouted.length > 0) {
    parts.push(
      `Deploy build failed — ${unrouted.length} route(s) reached no unit and would 404 once deployed:\n  ` +
        unrouted
          .map((r) => `${r.method} ${r.route} (func ${r.pikkuFuncId})`)
          .join('\n  ')
    )
  }
  if (messaging.length > 0) {
    parts.push(
      `Deploy build failed — ${messaging.length} messaging registrations require a standalone deployment. Only webhooks can run in separate units.\n  ` +
        messaging.map(describeUnservedMessaging).join('\n  ') +
        `\n  Serve them from a standalone deploy, or change them to type: 'webhook'.`
    )
  }
  return parts.join('\n\n')
}

export const describeUnservedMessaging = (messaging: UnservedMessaging) =>
  `${messaging.name} (${messaging.type}${messaging.route ? ` ${messaging.route}` : ''})`

/** What `db update` in the artifact compares the database with. */
const DECLARED_SCHEMA_FILE = 'declared-schema.gen.json'

const MERGED_SERVER_UNIT_NAME = 'pikku-server-container'
const UNITS_DIR_NAME = 'units'
const CONTAINER_DIR_NAME = 'container'

function attachBundleMetadata(
  manifest: DeploymentManifest,
  bundled: BundleResult[]
): void {
  if (bundled.length === 0) return
  const byUnitName = new Map(bundled.map((b) => [b.unitName, b]))
  for (const unit of manifest.units) {
    const bundle = byUnitName.get(unit.name)
    if (!bundle) continue
    unit.bundleHash = bundle.bundleHash
    unit.bundleSizeBytes = bundle.bundleSizeBytes
    unit.exactDependenciesHash = bundle.exactDependenciesHash
    unit.exactDependencies = bundle.exactDependencies
    unit.exactOptionalDependencies = bundle.exactOptionalDependencies
  }
}

function findLockfile(projectDir: string): string | null {
  for (const name of ['yarn.lock', 'package-lock.json', 'pnpm-lock.yaml']) {
    const p = join(projectDir, name)
    if (existsSync(p)) return p
  }
  return null
}

/**
 * The project's declared version, or nothing.
 *
 * Absent is a real answer — a project need not version itself — and is better
 * reported as unknown than as a number this made up.
 */
export function resolveProjectVersion(projectDir: string): string | undefined {
  try {
    const pkg = JSON.parse(
      readFileSync(join(projectDir, 'package.json'), 'utf-8')
    )
    return typeof pkg.version === 'string' ? pkg.version : undefined
  } catch {
    return undefined
  }
}

/**
 * The database a standalone bundle has to open for itself.
 *
 * Every other provider deploys onto a host that supplies `kysely` — `pikku dev`
 * builds one, a Cloudflare deploy binds one — so `createSingletonServices` is
 * written expecting it. A standalone artifact has no host, and shipped one that
 * never got a connection at all: the app booted straight into whatever its
 * services factory does when the database is missing, which for the generated
 * templates is a throw.
 *
 * Engine is resolved the way every other pikku host resolves it: `createConfig`
 * first, through the same `loadUserConfigForDb` the db commands use, and the
 * `db/sqlite` / `db/postgres` conventions only as the fallback. Reading the
 * directory alone left an app that declares its database in config and keeps no
 * migrations getting a connection under `pikku dev` and none in its artifact —
 * the same crash, reached a different way. A config that cannot be loaded falls
 * back to the directories rather than failing the build, because a project with
 * no database at all must still bundle.
 *
 * Both at once is refused rather than resolved, whether the two arrive as two
 * migration directories or as `sqliteDb` beside `postgresUrl`. Picking one would
 * be picking which database the deployed app talks to on the strength of
 * directory order, and the failure — an app running happily against the wrong,
 * fully valid schema — is invisible until someone reads the data.
 *
 * Only the engine travels. A configured SQLite path is a developer's local file
 * and has no meaning on the target host, which names its own through
 * `PIKKU_DATA_DIR`.
 *
 * The migrations are copied in beside the bundle under the same `db/<engine>/`
 * path they have in the project, which is also where Pikku Studio Cloud's build container
 * stages them. Two producers writing the artifact cannot disagree about where
 * the SQL lives, and `bundle.js db migrate` finds it either way.
 */
export async function resolveStandaloneDb(
  projectDir: string,
  pikkuDir: string,
  unitDir: string,
  sourceDirs: string[],
  logger: BuildLogger,
  sqliteExtensions?: string[],
  {
    withSqliteLibrary = false,
    compileTarget,
    declareSchema,
  }: {
    withSqliteLibrary?: boolean
    compileTarget?: SqliteBuildTarget
    declareSchema?: () => Promise<DeclaredSchema | undefined>
  } = {}
): Promise<
  | {
      engine: 'sqlite' | 'postgres'
      coercionImportPath?: string
      declaredSchemaImportPath?: string
      sqliteExtensions?: string[]
      sqliteLibrary?: string
    }
  | undefined
> {
  const engine = await detectDatabaseDialect(
    projectDir,
    sourceDirs,
    logger,
    'a standalone build'
  )
  if (!engine) return undefined

  // Absent for a database whose schema is created outside the migrator, which
  // is a database to connect to rather than a reason to hand the app none.
  const migrationsDir = join(projectDir, 'db', engine)
  if (existsSync(migrationsDir)) {
    await cp(migrationsDir, join(unitDir, 'db', engine), {
      recursive: true,
    })
  }

  const { extensions, library } =
    engine === 'sqlite'
      ? await stageSqliteExtensions(projectDir, unitDir, sqliteExtensions, {
          withLibrary: withSqliteLibrary,
          compileTarget,
        })
      : { extensions: [], library: undefined }
  if (extensions.length > 0) {
    logger.info(`SQLite extensions: ${extensions.join(', ')}`)
  }
  if (library) logger.info(`SQLite library: ${library}`)
  const declaredSchema = await declareSchema?.()
  if (declaredSchema) {
    await writeFile(
      join(unitDir, DECLARED_SCHEMA_FILE),
      JSON.stringify(declaredSchema)
    )
    if ('problems' in declaredSchema) {
      logger.warn(
        `This build cannot answer \`db update\`: ${declaredSchema.problems.join(' ')}`
      )
    }
  }
  const staged = {
    ...(declaredSchema
      ? { declaredSchemaImportPath: `./${DECLARED_SCHEMA_FILE}` }
      : {}),
    ...(extensions.length > 0 ? { sqliteExtensions: extensions } : {}),
    ...(library ? { sqliteLibrary: library } : {}),
  }

  // Absent for an app that annotates no columns, which is a database with
  // nothing to coerce rather than a reason to hand the app no database.
  const coercionFile = join(pikkuDir, 'db', 'coercion.gen.ts')
  if (!existsSync(coercionFile)) return { engine, ...staged }

  let rel = relative(unitDir, coercionFile).replace(/\\/g, '/')
  if (!rel.startsWith('.')) rel = `./${rel}`

  return {
    engine,
    coercionImportPath: rel.replace(/\.ts$/, '.js'),
    ...staged,
  }
}

export async function runBuildPipeline(options: {
  projectDir: string
  projectId: string
  provider: ProviderAdapter
  inspectorState: InspectorState
  serverlessIncompatible?: string[]
  defaultTarget?: 'serverless' | 'server'
  grouping?: GroupingConfig
  globalHTTPPrefix?: string
  getEntryContext: (
    unitDir: string,
    pikkuDir: string,
    unit: DeploymentManifest['units'][0],
    state: InspectorState
  ) => unknown
  /**
   * A built frontend to ship with the bundle — the one `frontends` entry that sets `serve`.
   * Single-unit builds only — a decomposed deployment has no one unit
   * that owns the origin the UI would be served from.
   */
  frontend?: {
    dir: string
    urlPrefix: string
    spaFallback: boolean
    ssr?: boolean
  }
  deployDir?: string
  /** The shared `.pikku`: db assets and services are project-wide. */
  outDir?: string
  /**
   * The backend's own filtered tree (`.pikku/backends/<name>`). A single-unit
   * bundle imports its bootstrap from here, so it carries only that backend.
   */
  backendDir?: string
  /**
   * The project's source roots, for finding the `createConfig` that declares
   * which database a standalone artifact has to open.
   */
  sourceDirs?: string[]
  /**
   * `db.sqliteExtensions` from pikku.config.json: the loadable extensions a
   * SQLite standalone ships and opens its database with. Defaults apply when
   * absent.
   */
  sqliteExtensions?: string[]
  /**
   * The content the project configures, resolved for this backend. The
   * standalone entry builds the `content` service from it.
   */
  content?: EntryGenerationContext['content']
  /** Works out what the project declares, for a provider whose artifact answers `db update`. */
  declareSchema?: () => Promise<DeclaredSchema | undefined>
  /** `deploy.embed` from pikku.config.json: files a standalone binary carries. */
  embed?: Record<string, string>
  /** Emit sourcemaps + per-unit `metafile.json` (debug-only). Default false. */
  debugArtifacts?: boolean
  /** Overrides the provider's own choice when set. See PikkuCLIConfig. */
  mangleIdentifiers?: boolean
  /** `deploy.splitting`; applied only where the provider ships the chunks. */
  splitting?: boolean
  /**
   * The resolved modules the host passed with `--platformServices`. The build
   * is refused when the provider does not include them.
   */
  platformServices?: readonly string[]
  logger: BuildLogger
  /** Bun.build, or esbuild when `deploy.bundler` asks for it. */
  bundler: Bundler
}): Promise<BuildPipelineResult> {
  const {
    projectDir,
    projectId,
    provider,
    inspectorState,
    getEntryContext,
    debugArtifacts,
    mangleIdentifiers,
    splitting,
    logger,
    bundler,
  } = options
  assertProviderTakesPlatformServices(provider, options.platformServices)
  if (splitting && !provider.shipsBundleChunks) {
    logger.info(
      `deploy.splitting does not apply to ${provider.name}; bundling into one file`
    )
  }
  const deployDir = options.deployDir ?? join(projectDir, '.deploy')
  const providerDir = join(deployDir, provider.deployDirName)

  // Step 1: Analyze
  const workflowQueues = provider.workflowQueues ?? true
  const manifest = analyzeDeployment(inspectorState, {
    projectId,
    serverlessIncompatible: options.serverlessIncompatible,
    defaultTarget: options.defaultTarget,
    grouping: options.grouping,
    globalHTTPPrefix: options.globalHTTPPrefix,
    workflowQueues,
  })

  for (const { unitName, route } of serverlessSseRoutes(manifest.units)) {
    logger.info(
      `Warning: SSE route ${route.method} ${route.route} (unit "${unitName}") holds a connection open on a serverless target: a published event will not reach it and it costs more than a WebSocket. Use a WebSocket channel, poll, or deploy it to a server target.`
    )
  }

  const unroutedWirings = provider.singleUnit
    ? []
    : unroutedHttpWirings(inspectorState.http.meta, manifest.units)
  const unservedMessagingList = provider.singleUnit
    ? []
    : unservedMessaging(inspectorState.messaging?.meta, manifest).map(
        ({ name, type, route }) => ({ name, type, route })
      )

  let bundled: BundleResult[] = []
  let bundleErrors: Array<{ unitName: string; error: string }> = []
  let codegenErrors: Array<{ unitName: string; error: string }> = []
  let infraPath: string | null = null
  const deploymentManifestPath = join(providerDir, 'deployment-manifest.json')
  const unitsDir = join(providerDir, UNITS_DIR_NAME)
  const containerDir = join(providerDir, CONTAINER_DIR_NAME)

  if (provider.singleUnit) {
    // Single-unit mode: bundle everything into one unit, use project's .pikku/ directly
    logger.info('Building standalone bundle...')

    const unitName = projectId
    const singleUnit: DeploymentManifest['units'][0] = {
      name: unitName,
      role: 'function',
      target: 'serverless',
      // Scenarios and steps are excluded for the same reason the analyzer drops
      // them: a single-unit bundle is still a deployment, and a test harness has
      // no business inside one.
      functionIds: Object.keys(withoutScenarios(inspectorState.functions.meta)),
      services: [],
      dependsOn: [],
      handlers: [],
      tags: [],
    }
    manifest.units = [singleUnit]

    const unitDir = join(providerDir, unitName)
    const pikkuDir = options.outDir ?? join(projectDir, '.pikku')
    const bootstrapDir = options.backendDir ?? pikkuDir
    await mkdir(unitDir, { recursive: true })

    let frontendMount: { urlPrefix: string; spaFallback: boolean } | undefined
    if (options.frontend) {
      const { dir, urlPrefix, spaFallback, ssr } = options.frontend
      await (ssr ? assertSsrFrontendBuilt(dir) : assertFrontendBuilt(dir))
      const keys = await materializeFrontend(dir, unitDir, { ssr })
      frontendMount = { urlPrefix, spaFallback, ...(ssr && { ssr }) }
      logger.info(`Frontend: ${keys.length} files from ${options.frontend.dir}`)
    }

    const embedded = await stageEmbeddedFiles(
      projectDir,
      unitDir,
      options.embed
    )
    if (embedded.length > 0) logger.info(`Embedded: ${embedded.join(', ')}`)

    const ctx: EntryGenerationContext = {
      ...(getEntryContext(
        unitDir,
        bootstrapDir,
        singleUnit,
        inspectorState
      ) as EntryGenerationContext),
      frontend: frontendMount,
      requiredServices: inspectorState.serviceAggregation.requiredServices,
      embedded: embedded.length > 0,
      ...(options.content && provider.buildsLocalContent
        ? { content: options.content }
        : {}),
      version: resolveProjectVersion(projectDir),
      db: await resolveStandaloneDb(
        projectDir,
        pikkuDir,
        unitDir,
        options.sourceDirs ?? ['src'],
        logger,
        options.sqliteExtensions,
        {
          withSqliteLibrary: provider.bundlesSqliteLibrary,
          // Only the compiled bun binary is cross-built; see the standalone
          // adapter's `bun build --compile --target`.
          compileTarget: provider.bundlesSqliteLibrary
            ? // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
              parseBunCompileTarget(process.env.PIKKU_COMPILE_TARGET)
            : undefined,
          declareSchema: provider.bundlesDeclaredSchema
            ? options.declareSchema
            : undefined,
        }
      ),
      coercionMap: readCoercionMap(join(pikkuDir, 'db', 'coercion.gen.ts')),
    }
    await prepareUnitPlatformServices({
      provider,
      ctx,
      state: inspectorState,
      requiredServices: inspectorState.serviceAggregation.requiredServices,
      projectServicesRead: inspectorState.projectServicesRead,
      requested: options.platformServices,
    })
    const source = provider.generateEntrySource(ctx)

    const entryPath = join(unitDir, 'entry.ts')
    await writeFile(entryPath, source, 'utf-8')

    const entryFiles = new Map<string, string>()
    entryFiles.set(unitName, entryPath)

    const bundleResult = await bundler.bundleUnits(
      projectDir,
      manifest,
      entryFiles,
      providerDir,
      {
        externals: provider.getExternals?.(),
        stubModules: provider.getStubModules?.(),
        aliases: provider.getAliases?.(),
        define: provider.getDefine?.(),
        platform: provider.getPlatform?.(),
        format: provider.getFormat?.(),
        mangleIdentifiers:
          mangleIdentifiers ?? provider.getMangleIdentifiers?.(),
        splitting: splitting && provider.shipsBundleChunks,
        noRequireShim: provider.getNoRequireShim?.(),
        sourcemap: debugArtifacts,
        emitMetafile: debugArtifacts,
      }
    )
    bundled = bundleResult.results
    bundleErrors = bundleResult.errors
    attachBundleMetadata(manifest, bundled)

    logger.info(
      `Bundled standalone${bundleErrors.length > 0 ? ` (${bundleErrors.length} errors)` : ''}`
    )
  } else if (manifest.units.length === 0) {
    logger.info('No backend units found, skipping codegen and bundling')
  } else {
    // Multi-unit mode: per-function decomposition
    const serverlessUnits = manifest.units.filter(
      (u) => u.target === 'serverless'
    )
    const serverUnits = manifest.units.filter((u) => u.target === 'server')

    logger.info(
      `Found ${manifest.units.length} units (${serverlessUnits.length} serverless, ${serverUnits.length} server), ${manifest.queues.length} queues, ${manifest.scheduledTasks.length} scheduled tasks`
    )

    // Step 2: Per-unit filtered codegen (serverless units only)
    // Server units share a single codegen pass (step 2b).
    const serverlessManifest = { ...manifest, units: serverlessUnits }
    logger.info('Generating per-unit codegen...')
    const { unitPikkuDirs, errors: serverlessCodegenErrors } =
      await generatePerUnitCodegen({
        projectDir,
        manifest: serverlessManifest,
        inspectorState,
        deployDir: unitsDir,
        workflowQueues,
        lazyAddons: provider.lazyAddonRegistration ?? false,
        onProgress: (unitName, status, error) => {
          if (status === 'start') {
            logger.info(`  Codegen: ${unitName}...`)
          } else if (status === 'done') {
            logger.info(`  Codegen: ${unitName} done`)
          } else if (status === 'error') {
            logger.error(`  Codegen: ${unitName} failed — ${error}`)
          }
        },
      })
    codegenErrors = serverlessCodegenErrors

    // Step 2b: Server units — single codegen pass with all server function IDs
    if (serverUnits.length > 0) {
      const serverUnitName = MERGED_SERVER_UNIT_NAME

      const forcedBy = [
        ...new Set(serverUnits.flatMap((u) => u.targetForcedBy ?? [])),
      ]
      const startedWorkflows = [
        ...new Set(serverUnits.flatMap((u) => u.startedWorkflows ?? [])),
      ].sort()

      // Create a merged server unit with all server function IDs
      const mergedServerUnit: DeploymentManifest['units'][0] = {
        name: serverUnitName,
        role: 'function',
        target: 'server',
        functionIds: serverUnits.flatMap((u) => u.functionIds),
        services: [],
        dependsOn: [],
        handlers: serverUnits.flatMap((u) => u.handlers),
        tags: [],
        ...(forcedBy.length > 0 && { targetForcedBy: forcedBy }),
        ...(startedWorkflows.length > 0 && { startedWorkflows }),
      }

      // Run per-unit codegen for the merged server unit (tree-shakes to only server functions)
      const serverManifest = { ...manifest, units: [mergedServerUnit] }
      const wiringFilterNames = serverUnits
        .filter((u) => u.role !== 'function')
        .flatMap((u) =>
          collectFilterNames(u, manifest, inspectorState, workflowQueues)
        )
      const { unitPikkuDirs: serverPikkuDirs, errors: serverCodegenErrors } =
        await generatePerUnitCodegen({
          projectDir,
          manifest: serverManifest,
          inspectorState,
          extraFilterNames: wiringFilterNames,
          deployDir: containerDir,
          resolveUnitDir: () => containerDir,
          workflowQueues,
          onProgress: (unitName, status, error) => {
            if (status === 'start') logger.info(`  Codegen: ${unitName}...`)
            else if (status === 'done')
              logger.info(`  Codegen: ${unitName} done`)
            else if (status === 'error')
              logger.error(`  Codegen: ${unitName} failed — ${error}`)
          },
        })

      for (const [k, v] of serverPikkuDirs) unitPikkuDirs.set(k, v)
      codegenErrors.push(...serverCodegenErrors)

      // Replace individual server units with the merged one in the manifest
      const mergedNames = new Set(serverUnits.map((u) => u.name))
      manifest.units = [...serverlessUnits, mergedServerUnit]

      // Anything that named one of the units just folded away has to follow it,
      // or the manifest ships a queue consumer and a cron pointing at a unit
      // that no longer exists.
      for (const queue of manifest.queues) {
        if (mergedNames.has(queue.consumerUnit)) {
          queue.consumerUnit = serverUnitName
        }
      }
      for (const task of manifest.scheduledTasks) {
        if (mergedNames.has(task.unitName)) {
          task.unitName = serverUnitName
        }
      }
      for (const unit of manifest.units) {
        unit.dependsOn = [
          ...new Set(
            unit.dependsOn.map((dep) =>
              mergedNames.has(dep) ? serverUnitName : dep
            )
          ),
        ].filter((dep) => dep !== unit.name)
        if (unit.dispatch) {
          const dispatch: Record<string, string> = {}
          for (const [rpcName, target] of Object.entries(unit.dispatch)) {
            const merged = mergedNames.has(target) ? serverUnitName : target
            if (merged !== unit.name) dispatch[rpcName] = merged
          }
          unit.dispatch =
            Object.keys(dispatch).length > 0 ? dispatch : undefined
        }
      }

      logger.info(
        `  Server container: ${serverUnits.length} functions merged into one unit`
      )
    }

    logger.info(`Codegen complete: ${unitPikkuDirs.size} units`)

    // Step 3: Generate entry points + Bundle
    logger.info('Bundling...')
    const serverlessEntryFiles = new Map<string, string>()
    const serverEntryFiles = new Map<string, string>()
    const coercionMap = readCoercionMap(
      join(
        options.outDir ?? join(projectDir, '.pikku'),
        'db',
        'coercion.gen.ts'
      )
    )

    for (const unit of manifest.units) {
      const pikkuDir = unitPikkuDirs.get(unit.name)
      if (!pikkuDir) continue

      const unitDir =
        unit.target === 'server' ? containerDir : join(unitsDir, unit.name)
      const entryPath = join(unitDir, 'entry.ts')
      await mkdir(unitDir, { recursive: true })

      const ctx: EntryGenerationContext = {
        ...(getEntryContext(
          unitDir,
          pikkuDir,
          unit,
          inspectorState
        ) as EntryGenerationContext),
        coercionMap,
      }
      await prepareUnitPlatformServices({
        provider,
        ctx,
        state: inspectorState,
        requiredServices: await readUnitRequiredServices(pikkuDir),
        projectServicesRead: inspectorState.projectServicesRead,
        requested: options.platformServices,
      })
      const source =
        unit.target === 'server'
          ? (provider.generateServerEntrySource?.(ctx) ??
            generateServerEntrySource(ctx))
          : provider.generateEntrySource(ctx)

      await writeFile(entryPath, source, 'utf-8')
      if (unit.target === 'server') {
        serverEntryFiles.set(unit.name, entryPath)
      } else {
        serverlessEntryFiles.set(unit.name, entryPath)
      }
    }

    const aggregated: BundleResult[] = []
    const aggregatedErrors: Array<{ unitName: string; error: string }> = []

    // Runtime-tier check, on a bundle of its own and ahead of the real one: the
    // provider's aliases and stubs would otherwise hide a Node-only import. A
    // unit that fails is reported and not bundled.
    const tierFailures = await verifyUnitsRuntime({
      provider,
      units: manifest.units,
      entryFiles: serverlessEntryFiles,
      projectDir,
      deadPatternsFor: (unit) =>
        getDeadGenFilePatterns(join(unitsDir, unit.name)),
    })
    for (const warning of tierFailures.warnings) logger.info(warning)
    const tierFailed = new Set(tierFailures.failures.map((f) => f.unitName))
    aggregatedErrors.push(...tierFailures.failures)
    for (const name of tierFailed) serverlessEntryFiles.delete(name)

    if (serverlessEntryFiles.size > 0) {
      const serverlessManifestForBundle = {
        ...manifest,
        units: manifest.units.filter(
          (u) => u.target !== 'server' && !tierFailed.has(u.name)
        ),
      }
      const result = await bundler.bundleUnits(
        projectDir,
        serverlessManifestForBundle,
        serverlessEntryFiles,
        providerDir,
        {
          externals: provider.getExternals?.(),
          stubModules: provider.getStubModules?.(),
          aliases: provider.getAliases?.(),
          define: provider.getDefine?.(),
          platform: provider.getPlatform?.(),
          format: provider.getFormat?.(),
          mangleIdentifiers:
            mangleIdentifiers ?? provider.getMangleIdentifiers?.(),
          noRequireShim: provider.getNoRequireShim?.(),
          sourcemap: debugArtifacts,
          emitMetafile: debugArtifacts,
          resolveOutputDir: (unit) => join(unitsDir, unit.name),
        }
      )
      aggregated.push(...result.results)
      aggregatedErrors.push(...result.errors)
    }

    if (serverEntryFiles.size > 0) {
      // Server bundles use `@pikku/node-http-server` (pure JS), so esbuild
      // can inline everything except node builtins. The bundler still
      // emits a package.json from the metafile; if a user pulls in a
      // native module the dep extractor surfaces it and `npm install`
      // inside the container picks it up.
      const serverManifestForBundle = {
        ...manifest,
        units: manifest.units.filter((u) => u.target === 'server'),
      }
      const result = await bundler.bundleUnits(
        projectDir,
        serverManifestForBundle,
        serverEntryFiles,
        providerDir,
        {
          externals: ['node:*'],
          aliases: undefined,
          define: undefined,
          platform: 'node',
          format: 'esm',
          mangleIdentifiers,
          noRequireShim: false,
          sourcemap: debugArtifacts,
          emitMetafile: debugArtifacts,
          resolveOutputDir: () => containerDir,
        }
      )
      aggregated.push(...result.results)
      aggregatedErrors.push(...result.errors)

      // Emit Dockerfile + .dockerignore alongside bundle.js for any
      // orchestrator that wants to `docker build` the container directly.
      if (result.results.length > 0) {
        await writeFile(
          join(containerDir, 'Dockerfile'),
          SERVER_DOCKERFILE,
          'utf-8'
        )
        await writeFile(
          join(containerDir, '.dockerignore'),
          SERVER_DOCKERIGNORE,
          'utf-8'
        )
      }
    }

    bundled = aggregated
    bundleErrors = aggregatedErrors
    attachBundleMetadata(manifest, bundled)

    logger.info(
      `Bundled ${bundled.length} units${bundleErrors.length > 0 ? ` (${bundleErrors.length} failed)` : ''}`
    )
  }

  if (bundleErrors.length > 0) {
    for (const f of bundleErrors) {
      logger.error(`  Failed: ${f.unitName} — ${f.error}`)
    }
  }

  // Step 4: Generate configs + infra manifest
  await mkdir(providerDir, { recursive: true })
  await writeFile(
    deploymentManifestPath,
    JSON.stringify(manifest, null, 2),
    'utf-8'
  )
  logger.info('Generated deployment manifest')

  await stageMigrations(projectDir, providerDir)

  const infraContent = provider.generateInfraManifest(manifest)
  if (infraContent) {
    infraPath = join(providerDir, 'infra.json')
    await writeFile(infraPath, infraContent, 'utf-8')
    logger.info('Generated infrastructure manifest')
  }

  if (provider.emitSideArtifacts) {
    await provider.emitSideArtifacts({
      buildDir: providerDir,
      manifest,
      logger,
    })
  }

  if (provider.generateProviderConfigs) {
    const providerConfigs = provider.generateProviderConfigs(manifest)
    for (const [filename, content] of providerConfigs) {
      const filePath = join(providerDir, filename)
      await mkdir(join(filePath, '..'), { recursive: true })
      await writeFile(filePath, content, 'utf-8')
    }
  }

  const lockfileSrc = findLockfile(projectDir)
  let configCount = 0
  for (const unit of manifest.units) {
    // Server units don't take per-unit provider configs (no wrangler.toml,
    // etc.) — their runtime is the emitted Dockerfile + bundle.js. Skip
    // both the provider config emit and the lockfile copy; the bundle is
    // self-contained and the Docker build uses npm install on its own.
    if (unit.target === 'server') continue

    const unitDir = provider.singleUnit
      ? join(providerDir, unit.name)
      : join(unitsDir, unit.name)
    await mkdir(unitDir, { recursive: true })
    const configs = provider.generateUnitConfigs(unit, manifest, projectId)
    for (const [filename, content] of configs) {
      await writeFile(join(unitDir, filename), content, 'utf-8')
    }
    if (lockfileSrc) {
      await copyFile(lockfileSrc, join(unitDir, 'yarn.lock'))
    }
    configCount++
  }
  logger.info(`Generated ${configCount} provider config files`)

  return {
    manifest,
    providerDir,
    deploymentManifestPath,
    infraPath,
    projectId,
    bundled,
    bundleErrors,
    codegenErrors,
    unroutedWirings,
    unservedMessaging: unservedMessagingList,
  }
}
