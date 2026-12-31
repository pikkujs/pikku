import { declareSchema, resolveDb } from '../db/local-db.js'
import { wiredAddons } from '../db/addon-declarations.js'
import { loadConfiguredDb } from '../../utils/database-dialect.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { FrontendKind, ProviderAdapter } from '@pikku/deploy'
import { filterInspectorState } from '@pikku/inspector'
import type { InspectorState } from '@pikku/inspector'
import type { Logger } from '@pikku/core/services'

import type { Bundler } from '../../deploy/bundler/bundler.interface.js'
import { runBuildPipeline } from '../../deploy/build-pipeline.js'
import {
  resolveDeploy,
  type ResolvedDeploy,
} from '../../deploy/resolve-deploy.js'
import { parseCLIFilters } from '../../utils/parse-cli-filters.js'
import { selectBackends } from '../../utils/select-backends.js'
import { servedFrontend } from '../../utils/frontend.js'
import { servicesStoring } from './db-generate.js'
import { loadCollectionDeclaration } from '../wirings/collections/load-collection-declaration.js'
import {
  largestImageBytes,
  resolveStandaloneContent,
} from '../../server/local-content-config.js'

/** One backend, with everything `deploy plan` and `deploy apply` need to build it. */
export type BackendDeploy = {
  name: string
  resolved: ResolvedDeploy
  providerName: string
  /** `.deploy` for a lone backend, `.deploy/<name>` once there are several. */
  deployDir: string
  /** The backend's filtered tree, `.pikku/backends/<name>`. */
  backendDir: string
  /** More than one backend is declared, so outputs are told apart by name. */
  many: boolean
}

type DeployConfig = Parameters<typeof resolveDeploy>[0] & {
  rootDir: string
  outDir: string
  backends?: Record<string, unknown>
}

/**
 * The backends a deploy run covers, each with its resolved provider. A
 * backend that names no provider deploys with the default, `standalone`.
 */
export const planBackendDeploys = (
  config: DeployConfig,
  options: { backend?: string; provider?: string }
): BackendDeploy[] => {
  const declared = Object.keys(config.backends ?? {})
  const names = selectBackends(config.backends, options.backend)
  const many = declared.length > 1
  return names.map((name) => {
    const resolved = resolveDeploy(config, { backend: name }, options.provider)
    return {
      name,
      resolved,
      providerName: resolved.provider,
      deployDir: many
        ? join(config.rootDir, '.deploy', name)
        : join(config.rootDir, '.deploy'),
      backendDir: join(config.outDir, 'backends', name),
      many,
    }
  })
}

/** One frontend a deploy run covers, with the provider it deploys through. */
export type FrontendDeploy = {
  name: string
  kind: FrontendKind
  providerName: string
  dir: string
  /** Set when `serve` ships it inside a backend's bundle. */
  embedded: boolean
}

type FrontendsConfig = Parameters<typeof resolveDeploy>[0] & {
  frontends?: Record<
    string,
    {
      kind?: FrontendKind
      dist?: string
      deploy?: unknown
      serve?: unknown
    }
  >
}

/**
 * The frontends a deploy run covers, each with its resolved provider.
 * `deploy: false` leaves one out. A `serve` frontend ships inside its backend's
 * bundle, so it must use that backend's provider.
 */
export const planFrontendDeploys = (
  config: FrontendsConfig,
  options: { provider?: string },
  backends: BackendDeploy[]
): FrontendDeploy[] => {
  const plans: FrontendDeploy[] = []
  for (const [name, frontend] of Object.entries(config.frontends ?? {})) {
    if (frontend.deploy === false) continue
    const resolved = resolveDeploy(config, { frontend: name }, options.provider)
    const embedded = Boolean(frontend.serve)
    if (embedded) {
      const own =
        typeof frontend.deploy === 'object' && frontend.deploy
          ? (frontend.deploy as { provider?: string }).provider
          : undefined
      const served = [...new Set(backends.map((b) => b.providerName))]
      if (
        own &&
        !options.provider &&
        served.length > 0 &&
        !served.includes(own)
      ) {
        throw new Error(
          `Frontend '${name}' sets serve, so it deploys inside its backend's bundle with that backend's provider (${served.join(', ')}), but frontends.${name}.deploy.provider is '${own}'. Remove frontends.${name}.deploy.provider, or remove serve.`
        )
      }
    }
    plans.push({
      name,
      kind: frontend.kind ?? 'spa',
      providerName: resolved.provider,
      dir: frontend.dist ?? 'dist',
      embedded,
    })
  }
  return plans
}

/**
 * A provider that hosts frontends only inside a backend's bundle (standalone:
 * one binary, no `deployFrontend`) takes a frontend that does not set `serve`
 * by embedding it, as if it set `serve: {}`. Without this the starter's own
 * frontend (`kind: "ssr"`, `deploy: true`, no `serve`, deployed on its own to
 * Cloudflare) stopped every standalone build, so a project made from it could
 * not pass `pikku ci -p standalone` (DEV-247).
 *
 * Only when no frontend already sets `serve`: a pikku server serves one
 * frontend, and the one the project chose wins. The resolved config is updated
 * too, because the backend build embeds whatever `servedFrontend` names.
 */
// knowledge: decisions/an-embed-only-provider-embeds-a-frontend-that-sets-no-serve.md
export const embedWhereProviderOnlyEmbeds = (
  frontend: FrontendDeploy,
  provider: ProviderAdapter,
  frontends: FrontendsConfig['frontends'],
  logger?: Pick<Logger, 'info'>
): FrontendDeploy => {
  const support = provider.frontends
  if (
    frontend.embedded ||
    !support?.embedded ||
    !support.kinds.includes(frontend.kind) ||
    typeof provider.deployFrontend === 'function'
  ) {
    return frontend
  }
  const config = frontends?.[frontend.name]
  if (!config || Object.values(frontends ?? {}).some((f) => f?.serve)) {
    return frontend
  }
  config.serve = { urlPrefix: '/', spaFallback: frontend.kind !== 'ssr' }
  logger?.info(
    `Frontend '${frontend.name}' is embedded in the backend's bundle: provider '${provider.name}' hosts frontends only that way.`
  )
  return { ...frontend, embedded: true }
}

/**
 * Throws unless the provider can host this frontend. Runs before any build so a
 * deploy that cannot ship a frontend fails with nothing built.
 */
export const assertFrontendSupported = (
  frontend: FrontendDeploy,
  provider: ProviderAdapter
): void => {
  const support = provider.frontends
  if (!support || !support.kinds.includes(frontend.kind)) {
    const supported =
      support && support.kinds.length > 0
        ? `it supports: ${support.kinds.join(', ')}`
        : 'it hosts no frontends'
    throw new Error(
      `Frontend '${frontend.name}' (kind ${frontend.kind}) cannot deploy to provider '${provider.name}': no ${frontend.kind} frontend support (${supported}). Set frontends.${frontend.name}.deploy.provider to a provider that supports ${frontend.kind}, or deploy: false.`
    )
  }
  if (frontend.embedded) {
    if (!support.embedded) {
      throw new Error(
        `Frontend '${frontend.name}' sets serve, but provider '${provider.name}' cannot embed a frontend in a backend bundle. Remove serve and give it a provider that hosts frontends, or deploy: false.`
      )
    }
    return
  }
  if (typeof provider.deployFrontend !== 'function') {
    throw new Error(
      `Frontend '${frontend.name}' cannot deploy to provider '${provider.name}': the provider declares frontend support but does not implement deployFrontend. Add serve to deploy it inside a backend bundle, or set deploy: false.`
    )
  }
}

/** With several backends one result file would be overwritten by each. */
export const resultFileFor = (
  resultFile: string | undefined,
  backend: BackendDeploy
): string | undefined =>
  resultFile && backend.many
    ? resultFile.replace(/(\.json)?$/, `.${backend.name}$1`)
    : resultFile

/** The inspector state this backend's filter keeps. */
export const backendState = (
  config: Parameters<typeof parseCLIFilters>[1],
  state: InspectorState,
  backend: BackendDeploy,
  logger: Logger
): InspectorState =>
  filterInspectorState(
    state,
    parseCLIFilters({}, config, backend.name),
    logger as never
  ) as InspectorState

/**
 * Said when the project configures `content` and nothing builds the service:
 * the provider does not, and no `--platformServices` module can have.
 */
export const unsuppliedContentWarning = (
  provider: Pick<ProviderAdapter, 'name' | 'buildsLocalContent'>,
  content: unknown,
  platformServices: readonly string[] | undefined,
  required = true
): string | undefined =>
  content &&
  required &&
  !provider.buildsLocalContent &&
  !platformServices?.length
    ? `This project configures \`content\`, and ${provider.name} does not build the content service from it. Unless createSingletonServices builds its own, \`!!content\` permissions answer 403 and uploads and assets are not served. Supply \`content\` from a --platformServices module, or deploy with the standalone provider.`
    : undefined

/**
 * The one provider whose generated entry starts the trigger service. Every
 * other provider (serverless, azure, cloudflare) deploys units that never
 * start one, so a trigger source wired for them never subscribes.
 */
const PROVIDER_WITH_TRIGGER_WORKER = 'standalone'

/**
 * Said when a project wires a trigger source that has consumers and deploys to
 * a provider with no long-running trigger worker. A source is a long-lived
 * subscription that only a trigger worker process runs, so its `wireTrigger`
 * consumers never fire there.
 */
export const unsupportedTriggerSourcesWarning = (
  provider: Pick<ProviderAdapter, 'name'>,
  triggers:
    | Pick<
        InspectorState['triggers'],
        'meta' | 'sourceMeta' | 'listenerSources' | 'disabledTriggers'
      >
    | undefined
): string | undefined => {
  if (provider.name === PROVIDER_WITH_TRIGGER_WORKER) return undefined
  if (!triggers) return undefined
  const consumed = new Set(Object.keys(triggers.meta ?? {}))
  const sources = [
    ...new Set([
      ...Object.keys(triggers.sourceMeta ?? {}),
      ...(triggers.listenerSources ?? []),
    ]),
  ].filter((name) => consumed.has(name))
  if (sources.length === 0) return undefined
  return `wireTriggerSource does not run on ${provider.name}, which has no long-running trigger worker: ${sources.map((n) => `'${n}'`).join(', ')} ${sources.length === 1 ? 'is a long-lived subscription' : 'are long-lived subscriptions'} that only a trigger worker process runs, so ${sources.length === 1 ? 'its' : 'their'} wireTrigger consumers will never fire. Use wireTriggerWebhookSource (an HTTP route, supported on serverless targets) or poll from a scheduled task, or deploy the project with the standalone provider.`
}

export const buildBackend = async (args: {
  config: DeployConfig & {
    globalHTTPPrefix?: string
    sourceDirs?: string[]
    runtimeDir?: string
    db?: Exclude<Parameters<typeof resolveDb>[4], string>
    content?: Parameters<typeof resolveStandaloneContent>[0]['rootContent']
    backends?: Record<
      string,
      { content?: { uploadUrlPrefix?: string; assetUrlPrefix?: string } }
    >
    frontends?: Parameters<typeof servedFrontend>[0]
  }
  backend: BackendDeploy
  provider: ProviderAdapter
  projectId: string
  inspectorState: InspectorState
  /** The state no backend's filter was applied to: the database holds every backend's tables. */
  projectState: InspectorState
  getEntryContext: Parameters<typeof runBuildPipeline>[0]['getEntryContext']
  debugArtifacts: boolean
  logger: Logger
  bundler: Bundler
  /** The resolved `--platformServices` modules. */
  platformServices?: readonly string[]
}) => {
  const { config, backend, provider } = args
  const frontend = servedFrontend(config.frontends)
  if (provider.singleUnit) {
    if (!existsSync(backend.backendDir)) {
      throw new Error(
        `${backend.backendDir} does not exist. Run \`pikku all\` first: a ${provider.name} deploy bundles the backend's own generated tree.`
      )
    }
    if (frontend && backend.many) {
      throw new Error(
        `Frontend '${frontend.name}' sets serve, and ${provider.name} ships it inside one backend's bundle, but this project declares several backends and no key says which one. Deploy one backend (--backend <name>), move the frontend to a provider that is not single-unit, or remove serve.`
      )
    }
  }
  const { resolved } = backend
  const content = resolveStandaloneContent({
    rootContent: config.content,
    backendContent: config.backends?.[backend.name]?.content,
    imageBytes: config.content
      ? largestImageBytes(await loadCollectionDeclaration(config.rootDir))
      : 0,
  })
  const warning = unsuppliedContentWarning(
    provider,
    content,
    args.platformServices,
    args.inspectorState.serviceAggregation.requiredServices.has('content')
  )
  if (warning) args.logger.warn(warning)
  const triggerWarning = unsupportedTriggerSourcesWarning(
    provider,
    args.inspectorState.triggers
  )
  if (triggerWarning) args.logger.warn(triggerWarning)
  return runBuildPipeline({
    projectDir: config.rootDir,
    projectId: args.projectId,
    provider,
    inspectorState: args.inspectorState,
    serverlessIncompatible: resolved.serverlessIncompatible,
    defaultTarget: resolved.target,
    grouping: resolved.grouping,
    mangleIdentifiers: resolved.mangleIdentifiers,
    splitting: resolved.splitting,
    globalHTTPPrefix: config.globalHTTPPrefix,
    getEntryContext: args.getEntryContext,
    frontend,
    deployDir: backend.deployDir,
    outDir: config.outDir,
    backendDir: backend.backendDir,
    sourceDirs: config.sourceDirs,
    sqliteExtensions: config.db?.sqliteExtensions,
    declareSchema: async () => {
      const sourceDirs = config.sourceDirs ?? ['src']
      const userConfig = await loadConfiguredDb(
        config.rootDir,
        sourceDirs,
        args.logger
      )
      const database = resolveDb(
        userConfig ?? {},
        config.rootDir,
        config.outDir,
        config.runtimeDir,
        config.db
      )
      return database
        ? declareSchema(
            database,
            config.rootDir,
            sourceDirs,
            args.logger,
            wiredAddons(args.projectState),
            servicesStoring(args.projectState)
          )
        : undefined
    },
    content,
    embed: resolved.embed,
    debugArtifacts: args.debugArtifacts,
    platformServices: args.platformServices,
    logger: args.logger as never,
    bundler: args.bundler,
  })
}

/** Said when a deploy run covers no backend and no frontend. */
export const NOTHING_TO_DEPLOY =
  'Nothing to deploy: this project declares no backends, and no frontend is set to deploy.'
