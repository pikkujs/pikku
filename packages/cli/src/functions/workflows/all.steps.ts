import { INCOMPLETE_FILE } from '../wirings/checks/read-checks.js'
import { writeFileInDir, removeFileInDir } from '../../utils/file-writer.js'
import { writeIncidentScaffold } from '../wirings/incidents/scaffold.js'
import { writeMessagingScaffold } from '../wirings/messaging/scaffold.js'
import { existsSync, readdirSync } from 'fs'
import { dirname, join, relative, resolve } from 'path'
import { pikkuSessionlessFunc } from '#pikku/function'
import {
  PRIMITIVE_FILE,
  ErrorCode,
  findUnusedFunctions,
  unresolvedSchemaReferences,
} from '@pikku/inspector'
import { assertNoPendingCodemods } from '../../codemods/assert-no-pending-codemods.js'
import { assertSingleCoreVersion } from '../../utils/assert-single-core-version.js'
import { checkAddonDependencyVersions } from '../../utils/addon-dependencies.js'
import { warnOnSplitTypeIdentity } from '../validate/type-identity-checks.js'
import { runStructureChecks } from '../validate/structure-checks.js'
import { findProjectRoot } from '../validate/validate.js'
import {
  pruneLegacyScaffoldFiles,
  refreshScaffoldsImportingRemovedEntryPoints,
  removeDisabledOriginScaffolds,
  removeRetiredScaffoldFiles,
} from '../../utils/remove-legacy-scaffold-file.js'
import { backendBuckets } from '../../utils/content-buckets.js'
import {
  PACKAGE_PASS_ENV,
  rootPackagePasses,
  runPikkuPackagePasses,
} from '../../utils/package-passes.js'
import { generateBackendCodegen } from '../../deploy/codegen/per-unit-codegen.js'
import {
  assembleBackendSdk,
  writeBackendPassSdk,
} from '../../utils/backend-sdk.js'
import { selectBackends } from '../../utils/select-backends.js'
import { writeSurfaceUsage } from '../surface/write-surface-usage.js'
import {
  RemoteAddonSyncError,
  runAddonSync,
  type RegistryInvoke,
} from '../../utils/remote-addon-sync.js'
import { writeAddonDeclaration } from '../db/addon-declarations.js'
import { extensionProblem } from '../wirings/package/addon-extension.js'
import { embeddedSealedAddons } from '../wirings/package/embedded-sealed-addons.js'
import { writeAddonCollection } from '../wirings/collections/collection-addon.js'
import { ensureDbTypes } from '../db/ensure-db-types.js'
import { COLLECTIONS_FILE } from '../wirings/collections/load-collection-declaration.js'
import {
  PikkuTypecheckFailedError,
  renderTscFull,
  renderTscSummary,
  runProjectTypecheck,
} from '../../utils/tsc-check.js'

type ScaffoldGenerator =
  | 'pikkuPublicRPC'
  | 'pikkuAnalytics'
  | 'pikkuCors'
  | 'pikkuAttentionScaffold'
  | 'pikkuFeatureFlagsScaffold'
  | 'pikkuOtlpRunsScaffold'
  | 'pikkuAdminFunctions'
  | 'pikkuVirtualUserFunctions'
  | 'pikkuPublicAgent'
  | 'pikkuEventsScaffold'
  | 'pikkuFlowWirings'

const scaffoldFiles = (
  config: any
): { file: string; generator: ScaffoldGenerator }[] => {
  const files: { file: string; generator: ScaffoldGenerator }[] = []
  if (config.scaffold?.flow && config.flowWiringsFile)
    files.push({
      file: config.flowWiringsFile,
      generator: 'pikkuFlowWirings',
    })
  if (config.scaffold?.rpc && config.publicRpcFile)
    files.push({ file: config.publicRpcFile, generator: 'pikkuPublicRPC' })
  if (config.scaffold?.analytics && config.analyticsFile)
    files.push({ file: config.analyticsFile, generator: 'pikkuAnalytics' })
  // The origins file is wanted by `scaffold.cors` and by the analytics origin
  // lock alike, so the one generator is queued for whichever needs it.
  if (config.corsOriginsFile)
    files.push({ file: config.corsOriginsFile, generator: 'pikkuCors' })
  if (config.scaffold?.attention && config.attentionFunctionsFile)
    files.push({
      file: config.attentionFunctionsFile,
      generator: 'pikkuAttentionScaffold',
    })
  if (config.scaffold?.featureFlags && config.featureFlagsFile)
    files.push({
      file: config.featureFlagsFile,
      generator: 'pikkuFeatureFlagsScaffold',
    })
  if (config.scaffold?.otlpRuns && config.otlpRunsFile)
    files.push({
      file: config.otlpRunsFile,
      generator: 'pikkuOtlpRunsScaffold',
    })
  if (config.scaffold?.admin && config.adminFunctionsFile)
    files.push({
      file: config.adminFunctionsFile,
      generator: 'pikkuAdminFunctions',
    })
  if (config.scaffold?.virtualUser && config.virtualUserFunctionsFile)
    files.push({
      file: config.virtualUserFunctionsFile,
      generator: 'pikkuVirtualUserFunctions',
    })
  if (config.scaffold?.agent && config.publicAgentFile)
    files.push({
      file: config.publicAgentFile,
      generator: 'pikkuPublicAgent',
    })
  if (config.scaffold?.events && config.eventsChannelFile)
    files.push({
      file: config.eventsChannelFile,
      generator: 'pikkuEventsScaffold',
    })
  return files
}

const RUN_RECORDS_DIR = 'runs'
// The remote addon sync writes SDKs into .pikku/remote before anything is
// generated, so its presence says nothing about whether codegen has run.
const REMOTE_SDK_DIR = 'remote'
// Written by a watcher that may outlive the tree it describes.
const WATCH_STATUS_FILE = 'status.json'
// Written first by the emails step, before anything else is generated.
const EMAILS_DIR = 'email'
// Filtered per-backend trees live beside the shared output.
const BACKENDS_DIR = 'backends'

const hasGeneratedOutput = (outDir: string): boolean =>
  existsSync(outDir) &&
  readdirSync(outDir).some(
    (entry) =>
      entry !== RUN_RECORDS_DIR &&
      entry !== REMOTE_SDK_DIR &&
      entry !== EMAILS_DIR &&
      entry !== WATCH_STATUS_FILE &&
      entry !== BACKENDS_DIR &&
      entry !== INCOMPLETE_FILE
  )

/**
 * What `pikku all` reads from the config: which optional passes run, and the
 * generated files the final bootstrap imports. None of it changes during a run.
 */
export type AllPlan = {
  addon: boolean
  hasPackages: boolean
  hasCollection: boolean
  scaffoldAgent: boolean
  openAPI: boolean
  next: boolean
  backendSdk: boolean
  typecheck: boolean
  backends: boolean
  files: {
    middleware: string
    permissions: string
    package: string
    modelAliases: string
    agentWiringMeta: string
    agentWirings: string
    scorerWiringMeta: string
    scorerWirings: string
    attentionFuncMeta: string
    attentionFuncWirings: string
    rpcInternalWiringMeta: string
    analyticsMeta: string
    schemaRegister: string
    httpWiringMeta: string
    httpWirings: string
    schedulersWiringMeta: string
    schedulersWiring: string
    triggersWiringMeta: string
    triggerSourcesMeta: string
    webhookSourcesMeta: string
    triggersWiring: string
    functionsMeta: string
    functions: string
    workflowsWiring: string
    queueWorkersWiringMeta: string
    queueWorkersWiring: string
    channelsWiringMeta: string
    channelsWiring: string
    messagingWiringMeta: string
    messagingWiring: string
    mcpWiringsMeta: string
    mcpWirings: string
    cliWiringMeta: string
    cliWirings: string
    credentials: string
  }
}

export const pikkuAllPreflight = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, variables }) => {
    // A split @pikku/core install silently breaks wiring registration
    // (workflows/RPCs "disappear"), so refuse to codegen against it.
    await assertSingleCoreVersion(config.rootDir, logger)
    // Imports a codemod would move break codegen further down.
    await assertNoPendingCodemods(config)
    // A linked dependency at a skewed version can exhaust the heap during the
    // typecheck, and an OOM aborts before anything can explain it. Say it now
    // or never.
    await warnOnSplitTypeIdentity(config.rootDir, logger)

    await pruneLegacyScaffoldFiles(config)
    await refreshScaffoldsImportingRemovedEntryPoints(config)
    await removeRetiredScaffoldFiles(config)
    await removeDisabledOriginScaffolds(config)
    await writeIncidentScaffold(config, logger, variables)
    await writeMessagingScaffold(config, logger, variables)
  },
})

export const pikkuAllPlan = pikkuSessionlessFunc<void, AllPlan>({
  func: async ({ config, variables }) => ({
    addon: !!config.addon,
    hasPackages: rootPackagePasses(config).length > 0,
    hasCollection:
      !config.addon && existsSync(join(config.rootDir, COLLECTIONS_FILE)),
    scaffoldAgent: !!config.scaffold?.agent,
    openAPI: !!config.openAPI,
    next: !!(
      config.clientFiles?.nextBackendFile || config.clientFiles?.nextHTTPFile
    ),
    backendSdk:
      !!config.backend &&
      String(await variables.get('PIKKU_DEPLOY_CODEGEN')) === '1',
    typecheck: !!(config.tsc || config.tscSummary),
    backends:
      String(await variables.get('PIKKU_DEPLOY_CODEGEN')) !== '1' &&
      String(await variables.get(PACKAGE_PASS_ENV)) !== '1' &&
      !config.addon &&
      Object.keys(config.backends ?? {}).length > 0,
    files: {
      middleware: config.middlewareFile,
      permissions: config.permissionsFile,
      package: config.packageFile,
      modelAliases: config.modelAliasesFile,
      agentWiringMeta: config.agentWiringMetaFile,
      agentWirings: config.agentWiringsFile,
      scorerWiringMeta: config.scorerWiringMetaFile,
      scorerWirings: config.scorerWiringsFile,
      attentionFuncMeta: config.attentionFuncMetaFile,
      attentionFuncWirings: config.attentionFuncWiringsFile,
      rpcInternalWiringMeta: config.rpcInternalWiringMetaFile,
      analyticsMeta: config.analyticsMetaFile,
      schemaRegister: `${config.schemaDirectory}/register.gen.ts`,
      httpWiringMeta: config.httpWiringMetaFile,
      httpWirings: config.httpWiringsFile,
      schedulersWiringMeta: config.schedulersWiringMetaFile,
      schedulersWiring: config.schedulersWiringFile,
      triggersWiringMeta: config.triggersWiringMetaFile,
      triggerSourcesMeta: config.triggerSourcesMetaFile,
      webhookSourcesMeta: config.webhookSourcesMetaFile,
      triggersWiring: config.triggersWiringFile,
      functionsMeta: config.functionsMetaFile,
      functions: config.functionsFile,
      workflowsWiring: config.workflowsWiringFile,
      queueWorkersWiringMeta: config.queueWorkersWiringMetaFile,
      queueWorkersWiring: config.queueWorkersWiringFile,
      channelsWiringMeta: config.channelsWiringMetaFile,
      channelsWiring: config.channelsWiringFile,
      messagingWiringMeta: config.messagingWiringMetaFile,
      messagingWiring: config.messagingWiringFile,
      mcpWiringsMeta: config.mcpWiringsMetaFile,
      mcpWirings: config.mcpWiringsFile,
      cliWiringMeta: config.cliWiringMetaFile,
      cliWirings: config.cliWiringsFile,
      credentials: config.credentialsFile ?? '',
    },
  }),
})

export const pikkuAllPackages = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config }) => {
    await runPikkuPackagePasses(rootPackagePasses(config), (pkg) =>
      logger.info(`• pikku all in ${pkg.entry}`)
    )
  },
})

export const pikkuAllSyncAddons = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config }, _data, { rpc }) => {
    try {
      await runAddonSync({
        config,
        logger,
        // Typed by the registry's synced SDK (see RegistryInvoke); a lock hit never calls it.
        resolveSdk: (request) =>
          (rpc.invoke as RegistryInvoke)('registry:resolveSdk', request),
      })
    } catch (e: any) {
      if (e instanceof RemoteAddonSyncError) {
        logger.critical(e.code, e.message)
      } else {
        logger.error(`Syncing remote addon SDKs failed: ${e?.message ?? e}`)
      }
    }
  },
})

export const pikkuAllProbeBootstrap = pikkuSessionlessFunc<
  void,
  { needsBootstrap: boolean }
>({
  func: async ({ logger, config }) => {
    const needsBootstrap = !hasGeneratedOutput(config.outDir)
    if (needsBootstrap) {
      logger.debug(`• .pikku directory not found, running bootstrap first...`)
    }
    return { needsBootstrap }
  },
})

export const pikkuAllDbTypes = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config }) => {
    const dbTypes = await ensureDbTypes(
      config.rootDir,
      config.outDir,
      config.runtimeDir,
      config.db
    )
    if (dbTypes === 'stubbed') {
      logger.warn(
        'db/schema.gen.ts could not be generated from the migrations; wrote an empty DB until `pikku db migrate` runs'
      )
    }
  },
})

/**
 * An inspection run for its effect on the cached state, which it never
 * returns. A step's return value is stored as the step result and stays
 * reachable for the life of the run, and an InspectorState holds a whole
 * ts.Program — so returning it pins one TypeScript program per inspection
 * instead of letting the previous one be collected. On a large project that is
 * the difference between ~1.7GB and ~2.6GB peak RSS, i.e. between fitting in a
 * 2GB CI heap and dying in it. Callers that need the state call
 * `getInspectorState()` directly (it caches), never through a step.
 */
export const pikkuAllInspect = pikkuSessionlessFunc<
  {
    refresh?: boolean
    setupOnly?: boolean
    bootstrapMode?: boolean
    reason?: string
  },
  void
>({
  func: async ({ logger, getInspectorState }, data) => {
    if (data.reason) logger.debug(`• ${data.reason}`)
    await getInspectorState(
      data.refresh ?? false,
      data.setupOnly ?? false,
      data.bootstrapMode ?? false
    )
  },
})

export const pikkuAllProbeScaffolds = pikkuSessionlessFunc<
  void,
  { functionTypesFileExists: boolean; missingScaffolds: string[] }
>({
  func: async ({ config }) => ({
    functionTypesFileExists: existsSync(config.functionTypesFile),
    missingScaffolds: scaffoldFiles(config)
      .filter((s) => !existsSync(s.file))
      .map((s) => s.generator),
  }),
})

export const pikkuAllProbeDeclaredWirings = pikkuSessionlessFunc<
  void,
  { workflows: boolean; cli: boolean }
>({
  func: async ({ getInspectorState }) => {
    const { workflows, cli } = await getInspectorState()
    return {
      workflows:
        Object.keys(workflows.meta).length > 0 ||
        Object.keys(workflows.graphMeta).length > 0,
      cli: Object.keys(cli.meta.programs).length > 0,
    }
  },
})

export const pikkuAllProbeAfterScaffold = pikkuSessionlessFunc<
  void,
  {
    rerunDefinitions: boolean
    credentialsTyped: boolean
    credentialsWired: boolean
  }
>({
  func: async ({ config, getInspectorState }) => {
    const state = await getInspectorState()
    const hasCredentials = !!(
      config.credentialsFile && state.credentials?.definitions.length
    )
    return {
      rerunDefinitions: !!(
        state.auth.definition || state.virtualUsers.definitions.length > 0
      ),
      credentialsTyped: hasCredentials,
      credentialsWired: !config.addon && hasCredentials,
    }
  },
})

export const pikkuAllProbeRpcInternalMap = pikkuSessionlessFunc<
  void,
  { hadRPCInternalMap: boolean }
>({
  func: async ({ config }) => ({
    hadRPCInternalMap: existsSync(config.rpcInternalMapDeclarationFile),
  }),
})

// A contract type reaches the schema generator only through a file that
// imports it, and for a type exported by nothing but its own function file
// that file is the RPC internal map, written after schemas. A first build has
// no map to read yet, so those schemas come out missing from a run that
// otherwise succeeds and the RPC dies with MissingSchemaError on its first
// call. Only on the build that created the map: a project whose references
// are unresolved for some other reason would otherwise pay a second
// inspection on every run for a re-generation that cannot help it.
export const pikkuAllProbeUnresolvedSchemas = pikkuSessionlessFunc<
  { hadRPCInternalMap: boolean },
  { unresolvedSchemas: boolean }
>({
  func: async ({ getInspectorState }, data) => ({
    unresolvedSchemas:
      !data.hadRPCInternalMap &&
      unresolvedSchemaReferences(await getInspectorState()).length > 0,
  }),
})

// A type the run itself writes is missing from every inspection taken before it
// was written, which on a clean checkout can be the newest one.
export const pikkuAllProbeUnresolvedTypes = pikkuSessionlessFunc<void, boolean>(
  {
    func: async ({ logger }) =>
      (logger as any).hasTrackedDiagnostic?.(
        ErrorCode.SOURCE_REFERENCE_UNRESOLVED
      ) ?? false,
  }
)

// The inspector checks that a wired addon's declared dependencies are mapped
// to the right packages; whether the versions fit needs semver, which stays out
// of the inspector.
export const pikkuAllAddonDependencyVersions = pikkuSessionlessFunc<void, void>(
  {
    func: async ({ logger, config, getInspectorState }) => {
      const { rpc: rpcState } = await getInspectorState()
      for (const problem of checkAddonDependencyVersions(
        config.rootDir,
        rpcState.wireAddonDeclarations
      )) {
        logger.critical(problem.code, problem.message)
      }
      for (const message of embeddedSealedAddons(
        config.rootDir,
        rpcState.wireAddonDeclarations
      )) {
        logger.critical(ErrorCode.ADDON_EXTENSION_NOT_DECLARED, message)
      }
    },
  }
)

export const pikkuAllAddonDeclarations = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    // Written on every build, empty when the addon has no tables: the
    // consumer reads an absent file as a package that cannot say whether it
    // ships a schema, which is a broken publish rather than a quiet no.
    const { tables } = await writeAddonDeclaration(
      config.rootDir,
      config.outDir,
      config
    )
    await writeAddonCollection(config.rootDir, config.outDir)
    const problem = extensionProblem(
      config.addon,
      await getInspectorState(),
      tables
    )
    if (problem) {
      logger.critical(ErrorCode.ADDON_EXTENSION_NOT_DECLARED, problem)
    }
  },
})

// A backend pass cuts its remote SDK; the parent moves both SDKs into
// .pikku/sdk/<backend>/ once every pass is done.
export const pikkuAllBackendSdk = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    writeBackendPassSdk(
      logger,
      await getInspectorState(),
      config,
      config.backend!
    )
  },
})

export const pikkuAllPrimitives = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    const { primitives } = await getInspectorState()
    const file = join(config.outDir, PRIMITIVE_FILE)
    if (primitives || config.addon) {
      const metadata = primitives ?? {
        version: 1,
        primitives: {},
        declarations: {},
      }
      await writeFileInDir(logger, file, JSON.stringify(metadata, null, 2))
    } else if (existsSync(file)) await removeFileInDir(logger, file)
  },
})

// Reads the counters the inspector accumulated during the sweep it already
// makes — no second pass over the project's source, and nothing retained.
export const pikkuAllSurfaceUsage = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    const { surfaceUsage } = await getInspectorState()
    await writeSurfaceUsage(logger, config, surfaceUsage ?? {})
  },
})

export const pikkuAllStructureChecks = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config }) => {
    const projectDir = config.configFile
      ? dirname(config.configFile)
      : config.rootDir
    const findings = await runStructureChecks(
      projectDir,
      await findProjectRoot(projectDir)
    )
    for (const finding of findings) {
      const message =
        `${finding.id}: ${finding.message} (${relative(projectDir, resolve(projectDir, finding.path)) || '.'})` +
        (finding.fixHint
          ? `\n  ${finding.fixHint.replaceAll('\n', '\n  ')}`
          : '')
      if (finding.severity === 'info') {
        logger.debug(message)
      } else {
        logger.diagnostic({
          severity: finding.severity === 'warn' ? 'warn' : 'critical',
          code: ErrorCode.PROJECT_STRUCTURE_PROBLEM,
          message,
        })
      }
    }
  },
})

// Disabled functions are left out of everything else; say which, once. An app
// function nothing uses fails `pikku validate --codegen` (error, not critical,
// so the build itself still goes through). Addon functions are never judged.
export const pikkuAllDisabledAndUnused = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    const state = await getInspectorState()
    const disabled = Object.values(state.functions.disabled ?? {})
    if (disabled.length > 0) {
      logger.warn(
        `${disabled.length} disabled function${disabled.length === 1 ? '' : 's'} left out of the build:\n` +
          disabled
            .map(
              (fn) =>
                `  ${fn.name} (${relative(config.rootDir, fn.sourceFile)})` +
                (fn.reason ? `: ${fn.reason}` : '')
            )
            .join('\n')
      )
    }
    for (const fn of findUnusedFunctions(state, { addon: !!config.addon })) {
      logger.diagnostic({
        severity: 'error',
        code: ErrorCode.UNUSED_FUNCTION,
        message:
          `'${fn.name ?? fn.pikkuFuncId}'` +
          (fn.sourceFile
            ? ` in ${relative(config.rootDir, fn.sourceFile)}`
            : '') +
          ' is not wired, exposed or called by anything. Use it, or mark it `disabled`.',
      })
    }
  },
})

// Opt-in type-check gate (--tsc / --tsc-summary). Runs last, over the
// post-codegen project, so generated .pikku files are included — matching a
// real build. Printed here; the throw is what fails the run.
export const pikkuAllTypecheck = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config }) => {
    const result = await runProjectTypecheck(config.tsconfig, config.rootDir)
    logger.info(config.tsc ? renderTscFull(result) : renderTscSummary(result))
    if (result.errorCount > 0) {
      throw new PikkuTypecheckFailedError(
        `Type check failed: ${result.errorCount} error${result.errorCount === 1 ? '' : 's'}`
      )
    }
  },
})

// The shared pass wrote the full, unfiltered tree. Each backend is a filtered
// build of it, written to .pikku/backends/<name>/. Re-executed children
// (per-unit deploy codegen, and these backend passes themselves) run a single
// pass.
export const pikkuAllBackends = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    const selected = selectBackends(config.backends, config.backend)
    const state = await getInspectorState(false, false, false, true)
    const { errors, backendDirs } = await generateBackendCodegen({
      projectDir: config.configDir,
      // Where `pikku dev` and the deploy commands read them. For a root
      // project the main package's outDir is not <configDir>/.pikku, and a
      // tree written there stopped every standalone plan (#2624).
      outRoot: join(resolve(config.rootDir, config.outDir), 'backends'),
      backends: selected,
      contentBuckets: Object.fromEntries(
        selected.map((name) => [name, backendBuckets(config, name)])
      ),
      inspectorState: state,
      onProgress: (name, status) => {
        if (status === 'done') logger.debug(`• backend ${name} generated`)
      },
    })
    if (errors.length === 0) {
      for (const [name, backendOutDir] of backendDirs) {
        const sdk = assembleBackendSdk({
          projectDir: config.configDir,
          rootDir: config.rootDir,
          backend: name,
          backendOutDir,
          publish: config.backends?.[name]?.publish === true,
        })
        logger.debug(`• backend ${name} SDK at ${sdk.dir}`)
      }
    }
    if (errors.length > 0) {
      throw new Error(
        errors
          .map((e) => `Backend '${e.backend}' failed: ${e.error}`)
          .join('\n')
      )
    }
  },
})
