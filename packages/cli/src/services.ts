import {
  exposedClientFiles,
  finalGlueClientFiles,
} from './utils/backend-sdk.js'
import type {
  Config,
  Services,
  SingletonServices,
  UserSession,
} from '../types/application-types.js'
import type { CreateConfig } from '@pikku/core/types'
import type {
  CreateWireServices,
  CreateSingletonServices,
} from '@pikku/core/types'
import { pikkuCLIRender } from '@pikku/core/cli'
import {
  LocalVariablesService,
  LocalSecretService,
  LogLevel,
  NoopAuditService,
} from '@pikku/core/services'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { CLILogger } from './services/cli-logger.service.js'
import { CLIWorkflowMirror } from './services/ci-workflow-mirror.js'
import {
  getPikkuCLIConfig,
  tryGetPikkuCLIConfig,
} from './utils/pikku-cli-config.js'
import type { InspectorState, InspectorDiagnostic } from '@pikku/inspector'
import {
  serializeInspectorState,
  deserializeInspectorState,
  filterInspectorState,
  getInitialInspectorState,
  ErrorCode,
} from '@pikku/inspector'
import { inspect as inspectNative } from '@pikku/inspector/native'
import { selectInspectorEngine } from './inspector-engine.js'
import { findSourceFiles } from './utils/find-source-files.js'
import { checkAddonsWired } from './utils/project-packages.js'
import path from 'path'
import type { PikkuCLIConfig } from '../types/config.js'
import type { ForwardedLogMessage } from './services/cli-logger-forwarder.service.js'
import { CLILoggerForwarder } from './services/cli-logger-forwarder.service.js'
import { existsSync, readFileSync } from 'fs'
import { readFile, writeFile } from 'fs/promises'
import { loadManifest } from './utils/contract-versions.js'
import { getTsWriteGeneration } from './utils/file-writer.js'
import { join } from 'path'
import { NodeBundler } from './deploy/bundler/node-bundler.js'
import { BunBundler } from './deploy/bundler/bun-bundler.js'
import { NodeServerRunner } from './server/node-server-runner.js'
import { BunServerRunner } from './server/bun-server-runner.js'
import { parseCLIFilters } from './utils/parse-cli-filters.js'

const DIAGNOSTIC_CODE_TO_LINT_KEY: Record<
  string,
  keyof NonNullable<PikkuCLIConfig['lint']>
> = {
  [ErrorCode.SERVICES_NOT_DESTRUCTURED]: 'servicesNotDestructured',
  [ErrorCode.WIRES_NOT_DESTRUCTURED]: 'wiresNotDestructured',
  [ErrorCode.FUNCTION_DYNAMIC_IMPORT]: 'functionDynamicImport',
}

// Default severity for each lint rule when not explicitly configured.
// 'error' routes through logger.critical and always fails the build. Both
// default to 'error': a non-destructured services/wire param hides which
// services/transports a function uses (defeating tree-shaking) and usually masks
// a missing type behind a cast. The whole `wire` is never genuinely needed —
// destructure the transport you use (`{ rpc }`, `{ http }`, `{ channel }`).
const LINT_DEFAULTS: NonNullable<PikkuCLIConfig['lint']> = {
  servicesNotDestructured: 'error',
  wiresNotDestructured: 'error',
  functionDynamicImport: 'warn',
}

/** Line and column are 1-based, the way an editor and `tsc` count them. */
export const diagnosticPosition = ({
  sourceFile,
  position,
}: Pick<InspectorDiagnostic, 'sourceFile' | 'position'>): {
  file?: string
  line?: number
  column?: number
} => {
  if (!sourceFile) return {}
  try {
    const before = readFileSync(sourceFile, 'utf8').slice(0, position)
    const lines = before.split('\n')
    return {
      file: sourceFile,
      line: lines.length,
      column: lines[lines.length - 1]!.length + 1,
    }
  } catch {
    return { file: sourceFile }
  }
}

export function processDiagnostics(
  diagnostics: InspectorDiagnostic[],
  lint?: PikkuCLIConfig['lint'],
  log: Pick<CLILogger, 'warn' | 'critical'> = logger
): void {
  for (const diagnostic of diagnostics) {
    const lintKey = DIAGNOSTIC_CODE_TO_LINT_KEY[diagnostic.code]
    const severity = lintKey
      ? (lint?.[lintKey] ?? LINT_DEFAULTS[lintKey] ?? 'off')
      : 'off'
    if (severity === 'error') {
      log.critical(
        diagnostic.code as ErrorCode,
        diagnostic.message,
        diagnosticPosition(diagnostic)
      )
    } else if (severity === 'warn') {
      log.warn(`[${diagnostic.code}] ${diagnostic.message}`)
    }
  }
}

const logger = new CLILogger({ logLogo: false, silent: false })

/**
 * Default CLI renderer that logs output using the logger
 */
export const defaultCLIRenderer = pikkuCLIRender<ForwardedLogMessage>(
  (_services, data) => {
    if (!data) return
    const validLevels: ReadonlyArray<ForwardedLogMessage['level']> = [
      'trace',
      'debug',
      'info',
      'warn',
      'error',
    ]
    if (!validLevels.includes(data.level)) return
    logger[data.level]({ message: data.message, type: data.type })
  }
)

/**
 * Commands that must work in a directory that is not a Pikku project.
 * `skills install` writes agent skills into a repo that has no pikku.config.json
 * yet — that is the whole point of it — so it cannot require one to start, and
 * `doc` answers from the surface shipped inside the CLI rather than the project.
 * `report` files a report about pikku itself: a scaffold that never
 * produced a config, or a command run from the wrong directory, is exactly the
 * kind of thing worth reporting, so demanding a config would refuse the report
 * at the moment it is most worth having.
 * `cloud login` runs before there is a project to be inside, and `cloud
 * changes` reads a queue over the cloud API, resolving its project from the
 * git remote or `--project-id` — a harness emptying that queue is
 * often not sitting in the checkout it is about to edit.
 */
export const CONFIG_FREE_COMMANDS = new Set([
  'new.addon',
  'skills',
  'skills.list',
  'skills.install',
  'doc',
  'cloud.login',
  'cloud.logout',
  'cloud.auth.git',
  'report',
  'changes',
  'changes.list',
  'changes.wait',
  'changes.show',
  'changes.file',
  'changes.claim',
  'changes.ask',
  'changes.reply',
  'changes.shot',
  'changes.merge',
  'changes.release',
  'changes.done',
  'changes.start',
  'changes.backlog',
  'changes.ready',
  'changes.run',
  'changes.next',
  'changes.question',
  'changes.question.add',
  'changes.question.list',
  'changes.question.answer',
])

/**
 * Commands another program reads the stdout of, such as git reading a
 * credential helper's answer, so nothing but the command's own output may be
 * printed — not even the logo.
 */
export const SILENT_COMMANDS = new Set(['cloud.auth.git'])

/**
 * Commands whose stdout is the answer, read by a person's pipe or an agent:
 * the logo would sit in front of it. Their diagnostics still print.
 */
export const NO_LOGO_COMMANDS = new Set(['graph'])

export const createConfig: CreateConfig<
  Config,
  [PikkuCLIConfig, string[]?]
> = async (variables, data, commandPath = []) => {
  // Determine log level based on CLI flags with precedence:
  // --silent > --loglevel > --verbose > --info > default (info)
  let logLevel: LogLevel = LogLevel.info // default
  let isSilent = false
  // --output is constrained to 'text' | 'json' by the CLI parser
  // (choices + default in cli.wiring.ts), so no runtime validation
  // is needed here. --json is kept as an alias that forces 'json'.
  const outputMode: 'text' | 'json' = (data as any).json
    ? 'json'
    : ((data as any).output as 'text' | 'json')

  logger.setOutputMode(outputMode)

  if ((data as any).silent || SILENT_COMMANDS.has(commandPath.join('.'))) {
    logLevel = LogLevel.critical
    isSilent = true
  } else if ((data as any).loglevel) {
    const levelStr = (data as any).loglevel
    if (LogLevel[levelStr] !== undefined) {
      logLevel = LogLevel[levelStr as keyof typeof LogLevel]
    } else {
      logger.warn(
        `Invalid log level "${levelStr}". Valid levels: trace, debug, info, warn, error, critical. Using default (warn).`
      )
    }
  } else if ((data as any).verbose) {
    logLevel = LogLevel.debug
  } else if ((data as any).info) {
    logLevel = LogLevel.info
  }

  logger.setLevel(logLevel)
  logger.setSilent(isSilent)

  // Build gate: critical always fails; --fail-on-warn implies --fail-on-error.
  const extraFailOn: Array<'error' | 'warn'> = []
  if ((data as any).failOnWarn) extraFailOn.push('warn', 'error')
  else if ((data as any).failOnError) extraFailOn.push('error')
  logger.setFailOn(extraFailOn)

  // Display logo unless in silent mode
  if (
    !isSilent &&
    outputMode !== 'json' &&
    !NO_LOGO_COMMANDS.has(commandPath.join('.'))
  ) {
    logger.logLogo()
  }

  // A config-free command still uses the project config when one is there, so
  // it behaves the same inside a project; it just does not demand one.
  const configFree = CONFIG_FREE_COMMANDS.has(commandPath.join('.'))
  const cliConfig = configFree
    ? ((await tryGetPikkuCLIConfig(
        logger,
        data.config,
        [],
        data.outDir,
        variables
      )) ?? ({} as PikkuCLIConfig))
    : await getPikkuCLIConfig(
        logger,
        data.config,
        [],
        true,
        data.outDir,
        variables
      )

  await selectInspectorEngine({
    flag: (data as any).inspector,
    config: (cliConfig as any).inspector,
  })

  // Load inspector state from file if stateInput is provided
  let preloadedInspectorState: InspectorState | undefined = undefined

  if (data.stateInput) {
    try {
      logger.info(`Loading inspector state from ${data.stateInput}`)
      const stateJson = await readFile(data.stateInput, 'utf-8')
      const serializedState = JSON.parse(stateJson)
      preloadedInspectorState = deserializeInspectorState(serializedState)
      logger.info(`Inspector state loaded successfully`)
    } catch (error: any) {
      logger.error(
        `Failed to load inspector state from ${data.stateInput}: ${error.message}`
      )
      throw error
    }
  }

  // Destructure outDir from data so the resolved path from cliConfig is
  // preserved (getPikkuCLIConfig already resolves relative --outDir to
  // an absolute path and recomputes all derived *File/*Dir paths).
  const { outDir: _rawOutDir, ...dataWithoutOutDir } = data
  const backend = (data as { backend?: string }).backend
  if (backend && !cliConfig.backends?.[backend]) {
    const declared = Object.keys(cliConfig.backends ?? {})
    throw new Error(
      `Unknown --backend '${backend}'. Declared backends: ${declared.join(', ') || '(none)'}`
    )
  }
  // A backend pass writes its clients inside its own output directory; the
  // parent moves them to .pikku/sdk/<backend>/. Frontend glue in the
  // frontend's source is written by the parent, against the final place.
  const isBackendPass =
    // oxlint-disable-next-line node/no-process-env -- kept on process.env until #2788 (which edits this file) lands; then read through the variables service createConfig and createSingletonServices already hold
    Boolean(backend) && process.env.PIKKU_DEPLOY_CODEGEN === '1'
  const glue = cliConfig.clientFiles ?? {}
  const hasGlue = Object.keys(glue).some((k) =>
    [
      'rpcFile',
      'authClientFile',
      'nextBackendFile',
      'nextHTTPFile',
      'tanstackStartFile',
      'nextBackendTransport',
    ].includes(k)
  )
  const declared = Object.keys(cliConfig.backends ?? {})
  let clientFiles = cliConfig.clientFiles
  if (isBackendPass) {
    clientFiles = { ...glue, ...exposedClientFiles(cliConfig.outDir) }
  } else if (hasGlue && !cliConfig.addon) {
    if (declared.length === 0) {
      throw new Error(
        `clientFiles frontend glue (rpcFile, nextBackendFile, tanstackStartFile, ...) imports a backend's SDK, and ${cliConfig.configPath} declares no backends. Remove clientFiles, or declare the backend whose SDK it imports.`
      )
    }
    if (declared.length !== 1) {
      throw new Error(
        `clientFiles frontend glue (rpcFile, nextBackendFile, tanstackStartFile, ...) imports one backend's SDK, and ${cliConfig.configPath} declares ${declared.length}. Declare exactly one backend until frontends choose theirs.`
      )
    }
    clientFiles = {
      ...glue,
      ...finalGlueClientFiles(cliConfig.configDir, declared[0]!),
    }
  }
  return {
    ...cliConfig,
    ...dataWithoutOutDir,
    clientFiles,
    // `pikku dev --frontends` is a flag, and the spread above would replace the
    // project's `frontends` table with its boolean.
    frontends: cliConfig.frontends,
    filters: parseCLIFilters(
      data as { names?: string[]; workflowMeta?: string[] },
      cliConfig,
      // `--backend` narrows which passes the parent runs; only the per-backend
      // child (spawned with PIKKU_DEPLOY_CODEGEN) and a `pikku dev --backend`
      // server apply that backend's filter.
      // oxlint-disable-next-line node/no-process-env -- kept on process.env until #2788 (which edits this file) lands; then read through the variables service createConfig and createSingletonServices already hold
      process.env.PIKKU_DEPLOY_CODEGEN === '1' ||
        commandPath.join('.') === 'dev'
        ? backend
        : undefined
    ),
    backend,
    preloadedInspectorState,
  }
}

/**
 * Singleton services factory for the Pikku CLI
 * This function creates the singleton services used by the CLI and is created once on start.
 */
export const createSingletonServices: CreateSingletonServices<
  Config,
  SingletonServices
> = async (config) => {
  const { rootDir, sourceDirs, filters, stateOutput } = config
  let preloadedInspectorState = config.preloadedInspectorState
  const variables = new LocalVariablesService()

  // Store unfiltered state
  let unfilteredState: InspectorState | undefined = preloadedInspectorState
  let unfilteredStateIsSetupOnly = false
  let inspectedTsGeneration: number | undefined
  let inspectorInvalidated = false

  let inspectPass = 0
  const warnedAddons = new Set<string>()

  /**
   * `unfiltered` is for commands that RUN the project rather than generate from
   * it. The CLI filters narrow what gets written out, which is meaningless to a
   * runner and actively wrong for one: `--tags` on `pikku scenario run` selects
   * which scenarios to run, and if it also narrowed the state the runner would
   * lose the very step functions it is about to call.
   */
  const getInspectorState = async (
    refresh: boolean = false,
    setupOnly: boolean = false,
    bootstrapMode: boolean = false,
    unfiltered: boolean = false
  ) => {
    // In bootstrap mode, return a minimal "zero state" with core types
    // This allows bootstrap to run immediately without inspecting the codebase
    if (bootstrapMode) {
      const corePackagePath = '@pikku/core/types'
      const initialState = getInitialInspectorState(rootDir)

      // Populate filesAndMethods with core types from @pikku/core
      initialState.filesAndMethods = {
        userSessionType: {
          file: corePackagePath,
          variable: 'CoreUserSession',
          type: 'CoreUserSession',
          typePath: corePackagePath,
        },
        wireServicesType: {
          file: corePackagePath,
          variable: 'CoreServices',
          type: 'CoreServices',
          typePath: corePackagePath,
        },
        singletonServicesType: {
          file: corePackagePath,
          variable: 'CoreSingletonServices',
          type: 'CoreSingletonServices',
          typePath: corePackagePath,
        },
        pikkuConfigType: {
          file: corePackagePath,
          variable: 'CoreConfig',
          type: 'CoreConfig',
          typePath: corePackagePath,
        },
      }

      return initialState
    }

    // Get or refresh the unfiltered state.
    // When a preloaded state was provided via --stateInput, skip re-inspection
    // because the preloaded state is already the complete unfiltered state.
    // Also re-run when the cache holds a setupOnly=true state but a full
    // inspection (setupOnly=false) is now requested — setupOnly skips
    // visitRoutes so variables/secrets/etc. are absent from that cache.
    if (
      !unfilteredState ||
      (refresh &&
        !preloadedInspectorState &&
        (inspectorInvalidated ||
          getTsWriteGeneration() !== inspectedTsGeneration)) ||
      (unfilteredStateIsSetupOnly && !setupOnly && !preloadedInspectorState)
    ) {
      // Run inspector WITHOUT filters to get full state
      const wiringFiles = await findSourceFiles(
        rootDir,
        sourceDirs,
        config.ignoreFiles || []
      )

      const scaffoldFiles = [
        config.adminFunctionsFile,
        config.meshRpcWorkersFile,
        config.webhookWorkersFile,
        config.webhookSourcesFile,
        config.remoteJobsFile,
        config.workflowRoutesFile,
        config.publicRpcFile,
        config.publicAgentFile,
        // The analytics ingest is generated into the scaffold dir and nothing
        // imports it — it is a wiring, not a module anyone calls — so without
        // this the route is written and never registered: no HTTP wiring, no
        // entry in the fetch client, an endpoint that 404s.
        config.analyticsFile,
        // The analytics origin lock and the CORS middleware are middleware
        // registrations nothing imports, and the origins file carries the
        // CORS_ORIGINS variable definition the deploy plan reads.
        config.analyticsOriginFile,
        config.corsFile,
        config.corsOriginsFile,
        // The attention functions, and their schemas and variables beside them.
        config.attentionFunctionsFile,
        config.attentionSchemasFile,
        // Same for the feature flag read wire.
        config.featureFlagsFile,
        // Same for the live runs routes.
        config.otlpRunsFile,
        // The auth scaffold (catch-all routes + session middleware) and its
        // sibling secrets file (defineSecret per provider) are generated into the
        // scaffold dir, which may live outside sourceDirs (e.g. a project's
        // `pikku/` dir). Add them explicitly so their wirings are inspected.
        config.authFile,
        config.authFile
          ? path.join(path.dirname(config.authFile), 'auth-secrets.gen.ts')
          : undefined,
        // Stateless-session split: middleware-only file nothing imports, so it's
        // unreachable via the import graph — add it explicitly to get inspected.
        config.authFile
          ? path.join(path.dirname(config.authFile), 'auth-middleware.gen.ts')
          : undefined,
      ]
      for (const file of scaffoldFiles) {
        if (file && !wiringFiles.includes(file) && existsSync(file)) {
          wiringFiles.push(file)
        }
      }

      const manifest = !setupOnly
        ? ((await loadManifest(join(config.rootDir, 'versions.pikku.json'))) ??
          undefined)
        : undefined
      const inspectStart = Date.now()
      unfilteredStateIsSetupOnly = setupOnly
      const tsGenerationAtInspect = getTsWriteGeneration()
      unfilteredState = await inspectNative(logger, wiringFiles, {
        setupOnly,
        rootDir,
        baseDir: config.mainPackage?.dir,
        isAddon: !!config.addon,
        tsconfig: config.tsconfig,
        types: {
          configFileType: config.configFile,
          userSessionType: config.userSessionType,
          singletonServicesFactoryType: config.singletonServicesFactoryType,
          wireServicesFactoryType: config.wireServicesFactoryType,
        },
        // Opt-in security lint (`--security`): scans function return types for
        // data-classification leaks. Off by default — it's the dominant codegen
        // cost. Never runs during a plain `pikku all`.
        classificationCheck: !setupOnly && !!config.security,
        strictMeta: !!(config as any).strictMeta,
        modelAliases: config.models ?? {},
        allow: config.allow ?? {},
        schemaConfig: !setupOnly
          ? {
              tsconfig: config.tsconfig,
              schemasFromTypes: config.schemasFromTypes,
              schema: config.schema,
              strictObjects: !!config.strictObjects,
              // Persist generated TS schemas under node_modules/.cache (gitignored
              // by convention) so a warm `pikku all` with unchanged function types
              // skips ts-json-schema-generator — the largest cold-run cost.
              cacheDir: path.join(rootDir, 'node_modules', '.cache', 'pikku'),
            }
          : undefined,
        openAPI:
          !setupOnly && config.openAPI
            ? { additionalInfo: config.openAPI.additionalInfo }
            : undefined,
        manifest,
      })

      logger.debug(`Inspector took ${Date.now() - inspectStart}ms`)
      // One row per inspector pass under PIKKU_TIMING, next to the step table
      // `pikku all` prints: the counts say what the pass did, the ms say what
      // it cost here. The benchmark gates on the counts.
      // oxlint-disable-next-line node/no-process-env -- kept on process.env until #2788 (which edits this file) lands; then read through the variables service createConfig and createSingletonServices already hold
      if (process.env.PIKKU_TIMING && unfilteredState.stats) {
        const s = unfilteredState.stats
        inspectPass++
        logger.info(
          `[INSPECT] pass=${inspectPass} ${setupOnly ? 'setup' : 'full'} ` +
            `files=${s.files} project=${s.projectFiles} reused=${s.filesReused} ` +
            `types=${s.types} instantiations=${s.instantiations} symbols=${s.symbols} ` +
            `cpu=${s.cpuMs}ms wall=${s.wallMs}ms heap=${s.heapUsedMb}MB`
        )
      }
      inspectedTsGeneration = tsGenerationAtInspect
      inspectorInvalidated = false

      if (
        'diagnostics' in unfilteredState &&
        unfilteredState.diagnostics.length > 0
      ) {
        processDiagnostics(unfilteredState.diagnostics, config.lint)
      }

      try {
        const { addonResolutionDirs, createAddonResolver } =
          await import('@pikku/inspector')
        for (const warning of checkAddonsWired(
          config.configPath,
          config.addonPackages,
          unfilteredState.rpc.wireAddonDeclarations,
          config.mainPackage?.dir ?? rootDir,
          (declaration) => {
            try {
              const manifest = createAddonResolver(
                addonResolutionDirs(rootDir, declaration.file)
              ).resolve(`${declaration.package}/package.json`)
              const name = JSON.parse(readFileSync(manifest, 'utf-8')).name
              return typeof name === 'string' ? name : declaration.package
            } catch {
              return declaration.package
            }
          }
        )) {
          if (!warnedAddons.has(warning)) {
            warnedAddons.add(warning)
            logger.warn(warning)
          }
        }
      } catch (error) {
        // A step that failed here runs again; the cached state would let the
        // second attempt skip this check and carry on.
        unfilteredState = undefined
        throw error
      }

      if (stateOutput) {
        try {
          logger.info(`Saving inspector state to ${stateOutput}`)
          const serialized = serializeInspectorState(unfilteredState)
          await writeFile(
            stateOutput,
            JSON.stringify(serialized, null, 2),
            'utf-8'
          )
          logger.info(`Inspector state saved successfully`)
        } catch (error: any) {
          logger.error(
            `Failed to save inspector state to ${stateOutput}: ${error.message}`
          )
          // Don't throw - state saving is optional/nice-to-have
        }
      }
    }

    if (unfiltered) {
      return unfilteredState as InspectorState
    }

    // Apply filters as a post-processing step
    const filteredState = filterInspectorState(unfilteredState, filters, logger)

    return filteredState as InspectorState
  }

  const invalidateInspectorState = () => {
    inspectorInvalidated = true
  }

  const loadInspectorStateFile = async (file: string) => {
    const serialized = JSON.parse(await readFile(file, 'utf-8'))
    preloadedInspectorState = deserializeInspectorState(serialized)
    unfilteredState = preloadedInspectorState
    unfilteredStateIsSetupOnly = false
  }

  const workflowService = new InMemoryWorkflowService({
    mirror: new CLIWorkflowMirror(logger),
  })

  // Resolve the runtime ONCE here, then inject runtime-specific implementations.
  // Keeping the check in this single place avoids `typeof Bun` branches leaking
  // into the deploy pipeline / dev command.
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined'
  const deployBundler = config.deploy?.bundler ?? 'auto'
  const bundleWithBun =
    deployBundler === 'bun' || (deployBundler === 'auto' && isBun)

  return {
    config,
    logger,
    variables,
    secrets: new LocalSecretService(variables),
    audit: new NoopAuditService(),
    getInspectorState,
    invalidateInspectorState,
    loadInspectorStateFile,
    workflowService,
    bundler: bundleWithBun ? new BunBundler() : new NodeBundler(),
    devServerRunner: isBun
      ? new BunServerRunner()
      : new NodeServerRunner(rootDir),
  }
}

export const createWireServices: CreateWireServices<
  SingletonServices,
  Services,
  UserSession
> = async ({ logger }, { cli, channel }) => {
  const vChannel = cli ? cli.channel : channel
  if (!vChannel) {
    throw new Error('No channel provided for CLI services')
  }
  return {
    logger: new CLILoggerForwarder(logger, vChannel),
  }
}
