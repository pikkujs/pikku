import { callUserCreateConfig } from '../../utils/call-user-create-config.js'
import { rm } from 'node:fs/promises'
import { basename, resolve } from 'path'
import { codegenStateFile, runCodegenChild } from './codegen-child.js'

import { pikkuSessionlessFunc } from '#pikku/function'
import { flattenScopeDefinitions } from '@pikku/core/scope'
import { resolveScaffoldFeature } from '../../utils/resolve-scaffold-feature.js'
import { registerOtlpRuns } from '../wirings/otlp/register-otlp-runs.js'
import { projectScopeDefinitions } from '../wirings/scopes/pikku-command-scopes.js'
import { flattenSystemRoleDefinitions } from '@pikku/core/role'
import {
  ConsoleLogger,
  InMemoryTriggerSourceStore,
  LocalSecretService,
} from '@pikku/core/services'
import { stopSingletonServices } from '@pikku/core/utils'
import { onShutdownSignals } from '@pikku/core/lifecycle'
import { pikkuState } from '@pikku/core/state'
import { wireAgentScorerQueueWorkers } from '@pikku/core/agent-scorer'
import { LocalMetaService } from '@pikku/core/services/local-meta'
import {
  VaultSecretService,
  vaultConnectionFromEnv,
} from '../../utils/vault-secret-service.js'
import { InMemorySchedulerService } from '@pikku/schedule'
import {
  resolveDb,
  createKysely,
  parseDatabaseUrl,
  type ResolvedDb,
} from '../db/local-db.js'
import {
  loadCreateLocalServices,
  loadUserBootstrap,
  loadUserModule,
} from './load-user-project.js'
import { registerScenarioInstrumentation } from '../wirings/scenarios/register-scenario-instrumentation.js'
import { createDevAgentRunner } from './dev-agent-runner.js'
import { loadPlatformServicesOption } from './platform-services-option.js'
import { runShutdownPhases } from './shutdown-phases.js'
import { appLifecycleFactory } from '../../deploy/platform-services.js'
import { composeServerLifecycles } from '@pikku/core/internal/platform-services'
import { resolveFrontendMount } from './serve-frontend.js'
import { servedFrontend } from '../../utils/frontend.js'
import { serverReadyLine } from '../../server/server-ready.js'
import {
  backendForContent,
  createLocalContent,
  largestImageBytes,
} from '../../server/local-content-config.js'
import { loadCollectionDeclaration } from '../wirings/collections/load-collection-declaration.js'
import { disableDevVirtualUserSignIn } from '../../server/virtual-user-sign-in.js'
import {
  isLoopbackHost,
  resolveBindHost,
  urlHostFor,
} from '../../utils/bind-address.js'
import { applyModelAliasOverride } from '../../utils/model-alias-override.js'
import { assertBackendToServe } from '../../utils/select-backends.js'
import { resolveProjectVersion } from '../../deploy/build-pipeline.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { asContextStorage, createRuntimeTelemetry } from '@pikku/core/otlp'
import { createAnalyticsSinks } from '@pikku/core/analytics'
import { installEventHubDistributor } from '@pikku/core/internal/event-hub'

export const serve = pikkuSessionlessFunc<
  {
    port?: string
    host?: string
    model?: string
    backend?: string
    platformServices?: string[]
  },
  void
>({
  remote: true,
  func: async (
    {
      logger,
      config,
      getInspectorState,
      loadInspectorStateFile,
      variables,
      devServerRunner,
    },
    { port, host, model, backend, platformServices }
  ) => {
    assertBackendToServe(config)
    disableDevVirtualUserSignIn(logger)
    applyModelAliasOverride(logger, model, config.models)
    // The tracer is always real and writes to the otlpSinks registry; an
    // endpoint only adds the HTTP exporter as one sink, and PIKKU_TELEMETRY=0 is
    // the inert case. A non-loopback endpoint throws here, at boot.
    // oxlint-disable-next-line node/no-process-env -- server bootstrap: the runtime telemetry reads its whole configuration from the environment it is given
    const telemetry = createRuntimeTelemetry(process.env, {
      logger: new ConsoleLogger(),
      serviceName: basename(config.rootDir),
      version: resolveProjectVersion(config.rootDir),
      contextStorage: asContextStorage(new AsyncLocalStorage()),
    })
    const analyticsSinks = createAnalyticsSinks()
    // Created before the app's services so a relay can be added from
    // `createSingletonServices`; the distributor stays here and is reached by
    // the transports, while services get the publisher and the registry.
    const { services: eventHubServices, connectClusterRelay } =
      installEventHubDistributor()
    const tracing = telemetry.enabled
      ? {
          tracer: telemetry.tracer,
          currentTrace: telemetry.currentTrace,
          recordSqlText: telemetry.recordSqlText,
        }
      : undefined
    const resolvedPort = parseInt(port || '3000', 10)
    const bindHostname = resolveBindHost(host)
    const hostname = urlHostFor(bindHostname)
    if (!isLoopbackHost(bindHostname)) {
      logger.warn(
        `pikku serve is listening on ${bindHostname}: anyone who can reach this machine can use the server.`
      )
    }
    const pikkuDir = resolve(config.rootDir, config.outDir)

    const stateFile = codegenStateFile()
    try {
      await runCodegenChild(stateFile, {
        command: ['meta', 'functions', 'list'],
        config: config.config,
        outDir: config.outDir,
        logLevel: (config as { logLevel?: string }).logLevel,
        output: (config as { output?: string }).output,
        inheritStdout: false,
      })
      await loadInspectorStateFile(stateFile)
    } finally {
      await rm(stateFile, { force: true })
    }
    const inspectorState = await getInspectorState()
    const { pikkuConfigFactory, singletonServicesFactory } =
      inspectorState.filesAndMethods

    if (!pikkuConfigFactory || !singletonServicesFactory) {
      logger.error(
        'createConfig and createSingletonServices must be defined in your project'
      )
      return
    }

    await loadUserBootstrap(pikkuDir)

    // Scenario instrumentation exists only on a locally served project: the
    // runner calls it over RPC to reset and snapshot coverage and stub calls.
    // It is registered here, after the app bootstrap, rather than generated
    // into the project — an app bootstrap is what a deployed bundle imports,
    // and coverage endpoints have no business in one.
    if (config.scaffold?.scenarios) {
      registerScenarioInstrumentation()
    }

    if (
      resolveScaffoldFeature('otlpRuns', config.scaffold?.otlpRuns).enabled &&
      telemetry.enabled
    ) {
      registerOtlpRuns({
        otlpSinks: telemetry.otlpSinks,
        eventHub: eventHubServices.eventHub,
        serviceName: basename(config.rootDir),
        logger,
      })
    }

    const configModule = await loadUserModule(pikkuConfigFactory.file)
    const servicesModule = await loadUserModule(singletonServicesFactory.file)
    const userCreateConfig = configModule[pikkuConfigFactory.variable]
    const userCreateSingletonServices =
      servicesModule[singletonServicesFactory.variable]

    const userConfig = await callUserCreateConfig(userCreateConfig, variables)

    const envDatabaseUrl = await variables.get('DATABASE_URL')
    const effectiveDbConfig = envDatabaseUrl
      ? parseDatabaseUrl(envDatabaseUrl)
      : userConfig
    const resolvedDb = resolveDb(
      effectiveDbConfig,
      config.rootDir,
      config.outDir,
      config.runtimeDir,
      config.db
    )
    const resolvedLocalDb: ResolvedDb | undefined = resolvedDb ?? undefined
    const kysely = resolvedLocalDb
      ? await createKysely(resolvedLocalDb, tracing)
      : undefined

    const requiredServices = inspectorState.serviceAggregation.requiredServices
    const hasAgents = Object.keys(inspectorState.agents.agentsMeta).length > 0
    const agentRunner =
      hasAgents || requiredServices.has('agentRunner')
        ? await createDevAgentRunner({
            logger,
            projectRoot: config.rootDir,
            variables,
          })
        : undefined

    const vaultConnection = vaultConnectionFromEnv()
    const vaultSecrets = vaultConnection
      ? new VaultSecretService(vaultConnection)
      : undefined

    const createLocalServices = await loadCreateLocalServices(
      config.rootDir,
      config.localServicesFile
    )
    // Only what the dev server alone has is passed in: the database it opened
    // (so sqlite extensions and embedded postgres apply), its event hub and
    // content store, and the gates read off the live inspector rather than the
    // ones baked in at the last codegen.
    await devServerRunner.prepare()
    const baseLocalServices = await createLocalServices(
      userConfig,
      {
        kysely: kysely ?? null,
        otlpSinks: telemetry.otlpSinks,
        analyticsSinks,
        logger: telemetry.enabled ? telemetry.logger : new ConsoleLogger(),
        variables,
        ...(telemetry.enabled ? { tracer: telemetry.tracer } : {}),
        ...(vaultSecrets ? { secrets: vaultSecrets } : {}),
        ...(agentRunner ? { agentRunner } : {}),
        metaService: new LocalMetaService(pikkuDir),
        schedulerService: new InMemorySchedulerService(),
        triggerSourceStore: new InMemoryTriggerSourceStore(),
        ...eventHubServices,
        getInspectorState,
      },
      {
        logger,
        requiredServices,
        scopes: flattenScopeDefinitions(
          projectScopeDefinitions(inspectorState, config)
        ),
        systemRoles: flattenSystemRoleDefinitions(
          inspectorState.systemRoles.definitions
        ),
        analyticsEvents: (inspectorState.analytics ?? []).flatMap(
          (declaration) => declaration.events
        ),
      }
    )

    const {
      services: localServices,
      serverLifecycle: hostLifecycle,
      paths: hostModulePaths,
    } = await loadPlatformServicesOption(platformServices, baseLocalServices, {
      rootDir: config.rootDir,
      // oxlint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
      env: process.env,
      requiredServices: [
        ...new Set([
          ...requiredServices,
          ...(inspectorState.projectServicesRead ?? []),
        ]),
      ],
    })

    // Built once the platform services have run, as they may hold the secrets.
    const usesContent =
      Boolean(config.content || userConfig.content) ||
      requiredServices.has('content')
    const ownContent =
      usesContent && !localServices.content
        ? await createLocalContent(
            {
              appContent: userConfig.content,
              rootContent: config.content,
              backendContent: backendForContent(
                config.backends,
                backend,
                'pikku serve'
              ).content,
              rootDir: config.rootDir,
              runtimeDir: config.runtimeDir,
              server: `http://${hostname}:${resolvedPort}`,
              imageBytes: largestImageBytes(
                await loadCollectionDeclaration(config.rootDir).catch(
                  () => null
                )
              ),
            },
            logger,
            localServices.secrets ?? new LocalSecretService(variables)
          )
        : undefined

    const singletonServices = await userCreateSingletonServices(userConfig, {
      ...localServices,
      ...(ownContent ? { content: ownContent.localContent } : {}),
    })
    // The runtime's own registries win: the tracer and the analytics fan-out
    // read these instances, so an app that returned others would lose its sinks,
    // and the event hub's publisher and registry are the distributor's own.
    const resolvedServices = {
      ...singletonServices,
      otlpSinks: telemetry.otlpSinks,
      analyticsSinks,
      ...eventHubServices,
      getInspectorState,
    }
    await connectClusterRelay(resolvedServices.clusterRelay)
    pikkuState(null, 'package', 'singletonServices', resolvedServices)
    resolvedServices.workflowService?.wireQueueWorkers?.()
    wireAgentScorerQueueWorkers()

    const serverLifecycleFactory = appLifecycleFactory(
      inspectorState,
      hostModulePaths,
      config.rootDir
    )
    const loadLifecycle = async () => {
      if (!serverLifecycleFactory) return undefined
      const m = await loadUserModule(serverLifecycleFactory.file)
      return m[serverLifecycleFactory.variable]
    }

    const frontend = servedFrontend(config.frontends)
    const frontendMount = frontend
      ? await resolveFrontendMount(frontend)
      : undefined
    const staticMounts = [
      ...(userConfig.staticMounts ?? []),
      ...(frontendMount ? [frontendMount] : []),
    ]
    const pikkuServer = devServerRunner.createServer(
      {
        ...userConfig,
        hostname: bindHostname,
        port: resolvedPort,
        content: ownContent?.localContentConfig,
        ...(staticMounts.length ? { staticMounts } : {}),
      },
      telemetry.enabled ? telemetry.logger : logger,
      { localContent: ownContent?.localContent }
    )

    const appLifecycle = await loadLifecycle()
    const lifecycle = hostLifecycle
      ? composeServerLifecycles([hostLifecycle, appLifecycle])
      : appLifecycle

    await pikkuServer.init()
    // Starts the cron tasks; without it a scheduled task never runs here.
    await resolvedServices.schedulerService?.start()
    await lifecycle?.beforeStart?.(resolvedServices)
    await pikkuServer.start()
    await lifecycle?.afterStart?.(resolvedServices)
    resolvedServices.workflowService?.startRecovery?.(
      userConfig.workflow?.recovery
    )

    // Not `resolvedPort`: `--port 0` asks the OS for a free port, and every URL
    // announced from here has to name the one it actually handed out.
    const boundPort = pikkuServer.port

    if (frontendMount) {
      logger.info(
        `Frontend available at http://${hostname}:${boundPort}${frontendMount.urlPrefix}`
      )
    }

    logger.info(serverReadyLine(hostname, boundPort))

    const onShutdown = async () => {
      logger.info('Stopping server...')
      try {
        await runShutdownPhases(logger, 'server', [
          [
            'workflow recovery',
            () => resolvedServices.workflowService?.stopRecovery?.(),
          ],
          ['beforeStop', () => lifecycle?.beforeStop?.(resolvedServices)],
          ['stopping singleton services', () => stopSingletonServices()],
          ['stopping the server', () => pikkuServer.stop()],
          ['afterStop', () => lifecycle?.afterStop?.(resolvedServices)],
        ])
      } finally {
        await telemetry.close()
        process.exit(0)
      }
    }
    // SIGINT (Ctrl-C) and SIGTERM (a supervisor) both stop the server; a second
    // signal while it stops is ignored. The finally block always exits the
    // process, so there is no caller to propagate a rejection to.
    onShutdownSignals(() => onShutdown())

    await new Promise(() => {})
  },
})
