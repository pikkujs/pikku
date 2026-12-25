import { readFile, readdir } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'
import type { JSONSchema7 } from 'json-schema'
import type { HTTPWiringsMeta } from '../wirings/http/http.types.js'
import type { ChannelsMeta } from '../wirings/channel/channel.types.js'
import type { ScheduledTasksMeta } from '../wirings/scheduler/scheduler.types.js'
import type { QueueWorkersMeta } from '../wirings/queue/queue.types.js'
import type { CLIMeta } from '../wirings/cli/cli.types.js'
import type {
  MCPResourceMeta,
  MCPToolMeta,
  MCPPromptMeta,
} from '../wirings/mcp/mcp.types.js'
import type { WorkflowsMeta } from '../wirings/workflow/workflow.types.js'
import type { FeaturesMeta } from '../wirings/workflow/scenario-meta.types.js'
import type { ResolvedVirtualUser } from './virtual-users-service.js'
import type { SystemRoleDefinitionsMeta } from '../wirings/role/role.types.js'
import type { FeatureFlagDefinitionsMeta } from '../wirings/flag/flag.types.js'
import type { ScopeDefinitionsMeta } from '../wirings/scope/scope.types.js'
import type { AnalyticsEventsMeta } from '../analytics/analytics.types.js'
import type {
  TriggerDeclarationsMeta,
  TriggerMeta,
  TriggerSourceMeta,
} from '../wirings/trigger/trigger.types.js'
import type { SecretDefinitionsMeta } from '../wirings/secret/secret.types.js'
import type { CredentialDefinitionsMeta } from '../wirings/credential/credential.types.js'
import type { VariableDefinitionsMeta } from '../wirings/variable/variable.types.js'
import type { OutgoingWebhooksMeta } from '../wirings/webhook/define-outgoing-webhook.js'
import type { WebhookSourcesMeta } from '../wirings/trigger/webhook-source.types.js'
import type {
  FunctionMeta,
  FunctionsMeta,
  PermissionMetadata,
} from '../function/function-meta.types.js'
import type { MiddlewareMetadata } from '../middleware/middleware.types.js'
import type { AgentsMeta } from '../wirings/agent/agent.types.js'
import type { MessagingMeta } from '../wirings/messaging/messaging.types.js'
import {
  applyMetaOverrides,
  canonicalLocale,
  localeFallbackChain,
  ownValue,
  mergeMetaOverrides,
} from '../i18n/meta-overrides.js'
import type {
  MetaLocaleOptions,
  MetaOverrideEntry,
  MetaOverrideKind,
  MetaOverrides,
} from '../i18n/meta-overrides.js'

export type {
  FunctionMeta,
  FunctionsMeta,
  MiddlewareMetadata as MiddlewareMeta,
  PermissionMetadata as PermissionMeta,
}
export type { AgentsMeta }
export type { MetaLocaleOptions, MetaOverrides }
/** Generated metadata for one agent. */
export type AgentMeta = AgentsMeta[string]

/**
 * Generated metadata for the MCP tools, resources and prompts the app exposes.
 */
export interface MCPMeta {
  resources: MCPResourceMeta
  tools: MCPToolMeta
  prompts: MCPPromptMeta
}

/** Generated map from each RPC name to the function it invokes. */
export type RPCMetaRecord = Record<string, string>

/**
 * Generated description of one service: its package, interface and expanded
 * properties.
 */
export interface ServiceMeta {
  name: string
  summary: string
  description: string
  package: string
  path: string
  version: string
  interface: string
  expandedProperties: Record<string, string>
}

/** Generated {@link ServiceMeta}, keyed by service name. */
export type ServicesMetaRecord = Record<string, ServiceMeta>

/** Where a middleware is defined and which services it uses. */
export interface MiddlewareDefinitionMeta {
  services: { optimized: boolean; services: string[] }
  sourceFile: string
  position: number
  exportedName: string | null
  factory?: boolean
  name?: string
  description?: string
  package?: string
}

/** One place a middleware definition is used. */
export interface MiddlewareInstanceMeta {
  definitionId: string
  sourceFile: string
  position: number
  isFactoryCall: boolean
}

/**
 * Middleware or permissions applied together to an HTTP route pattern or a tag.
 */
export interface GroupMeta {
  exportName: string | null
  sourceFile: string
  position: number
  services: { optimized: boolean; services: string[] }
  count: number
  instanceIds: string[]
  isFactory: boolean
}

/** Generated metadata for every middleware definition, use and group. */
export interface MiddlewareGroupsMeta {
  definitions: Record<string, MiddlewareDefinitionMeta>
  instances: Record<string, MiddlewareInstanceMeta>
  httpGroups: Record<string, GroupMeta>
  tagGroups: Record<string, GroupMeta>
}

/** Where a permission is defined and which services it uses. */
export interface PermissionDefinitionMeta {
  services: { optimized: boolean; services: string[] }
  sourceFile: string
  position: number
  exportedName: string | null
  factory?: boolean
  name?: string
  description?: string
}

/** Generated metadata for every permission definition. */
export interface PermissionsGroupsMeta {
  definitions: Record<string, PermissionDefinitionMeta>
}

/** Every `relativePath` below is relative to the `.pikku` root directory. */
export interface MetaService {
  /** Undefined for remote/non-local implementations. */
  readonly basePath?: string
  readFile(relativePath: string): Promise<string | null>
  readDir(relativePath: string): Promise<string[]>
  /** Relative to the project root, one level above `.pikku`. */
  readProjectFile(relativePath: string): Promise<string | null>
  /**
   * Reads an *installed addon package's* own `.pikku`, not the app's, with
   * `relativePath` rooted there (`../README.md` reaches the package root).
   * Optional because only local/Node implementations resolve packages — remote
   * ones omit it and callers guard with `?.`.
   */
  readPackageFile?(
    packageName: string,
    relativePath: string
  ): Promise<string | null>
  readPackageDir?(packageName: string, relativePath: string): Promise<string[]>

  getHttpMeta(): Promise<HTTPWiringsMeta>
  getChannelsMeta(): Promise<ChannelsMeta>
  getSchedulerMeta(): Promise<ScheduledTasksMeta>
  getQueueMeta(): Promise<QueueWorkersMeta>
  getCliMeta(): Promise<CLIMeta>
  getMcpMeta(): Promise<MCPMeta>
  getMessagingMeta(opts?: MetaLocaleOptions): Promise<MessagingMeta>
  getRpcMeta(): Promise<RPCMetaRecord>
  getWorkflowMeta(opts?: MetaLocaleOptions): Promise<WorkflowsMeta>
  getVirtualUsersMeta(): Promise<Record<string, ResolvedVirtualUser>>
  /**
   * The `environments` of pikku.config.json, cut down to the `production` flag
   * the virtual-user production rule reads. Optional so an existing
   * implementation keeps compiling; without it a run started from meta has only
   * `NODE_ENV` to go on.
   */
  getVirtualUserEnvironmentsMeta?(): Promise<
    Record<string, { production?: boolean }>
  >
  /**
   * The roles declared with `defineSystemRole`, keyed by name.
   *
   * A virtual user declares roles; a function checks scopes. Anything showing what a
   * virtual user can reach — the console's virtual user page, a run's catalogue — needs
   * this to get from one to the other, and needs it to be the same expansion the
   * seed granted from rather than a second one.
   */
  getSystemRolesMeta(
    opts?: MetaLocaleOptions
  ): Promise<SystemRoleDefinitionsMeta>
  /**
   * The scope trees declared with `defineScope`, keyed by root, each carrying
   * where it came from.
   *
   * The scope store holds the grantable ids; this holds what the store does
   * not — a root's display name and which addon, if any, declared it.
   */
  getScopesMeta(opts?: MetaLocaleOptions): Promise<ScopeDefinitionsMeta>
  /**
   * The flags declared with `defineFeatureFlags`, keyed by name.
   *
   * The declaration half only. What an operator set — the switch, the rollout,
   * the overrides — lives in the flag store and is read through the admin
   * surface, because it changes without a deploy and this does not.
   */
  getFeatureFlagsMeta(
    opts?: MetaLocaleOptions
  ): Promise<FeatureFlagDefinitionsMeta>
  /** The events declared with `defineAnalyticsEvents`, keyed by name. */
  getAnalyticsMeta(): Promise<AnalyticsEventsMeta>
  getFeaturesMeta(): Promise<FeaturesMeta>
  getTriggerMeta(opts?: MetaLocaleOptions): Promise<TriggerMeta>
  getTriggerSourceMeta(): Promise<TriggerSourceMeta>
  /**
   * The triggers declared `disabled` and every listener source by name, which
   * the runtime trigger meta leaves out. Read from a verbose meta file of names
   * only; an app generated without it answers empty lists.
   */
  getTriggerDeclarationsMeta?(): Promise<TriggerDeclarationsMeta>
  getFunctionsMeta(opts?: MetaLocaleOptions): Promise<FunctionsMeta>
  getMiddlewareGroupsMeta(): Promise<MiddlewareGroupsMeta>
  getPermissionsGroupsMeta(): Promise<PermissionsGroupsMeta>
  getAgentsMeta(): Promise<AgentsMeta>
  getSecretsMeta(opts?: MetaLocaleOptions): Promise<SecretDefinitionsMeta>
  getCredentialsMeta(
    opts?: MetaLocaleOptions
  ): Promise<CredentialDefinitionsMeta>
  getVariablesMeta(opts?: MetaLocaleOptions): Promise<VariableDefinitionsMeta>
  getOutgoingWebhooksMeta(): Promise<OutgoingWebhooksMeta>
  getWebhookSourcesMeta(): Promise<WebhookSourcesMeta>
  getServicesMeta(): Promise<ServicesMetaRecord>

  getSchema(schemaName: string): Promise<JSONSchema7 | null>
  getSchemas(schemaNames: string[]): Promise<Record<string, JSONSchema7 | null>>

  /**
   * The override tree for `locale` — the app's own `i18n/<locale>.json` as
   * `pikku all` compiled it, with each installed add-on's own translations
   * merged under `addon.<namespace>` beneath the app's override of them —
   * merged over the locale's fallbacks (`de-AT` over `de`). The getters that
   * take `{ locale }` apply it; a caller that reads an add-on's meta itself
   * applies `addon[namespace]` with `applyMetaOverrides`. Optional so an
   * existing implementation keeps compiling.
   */
  getMetaOverrides?(locale: string): Promise<MetaOverrides>

  clearCache(): void
}

type AddonsMetaRecord = Record<string, { package: string; remote?: boolean }>

/** Parses a JSON object; `onInvalid` hears about text that is not one, and the caller gets `null` either way. */
const parseJsonObject = <T>(
  content: string | null,
  onInvalid?: () => void
): T | null => {
  if (!content) return null
  try {
    const parsed = JSON.parse(content)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as T
    }
  } catch {}
  onInvalid?.()
  return null
}

const MAX_OVERRIDE_LOCALES = 64
const MAX_LOCALIZED_ENTRIES = 512

/** Sets `key`, dropping the least recently used entry beyond `max`; a read refreshes with {@link lruGet}. */
const lruSet = <V>(
  cache: Map<string, V>,
  key: string,
  value: V,
  max: number
) => {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > max) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

const lruGet = <V>(cache: Map<string, V>, key: string): V | undefined => {
  const value = cache.get(key)
  if (value !== undefined) {
    cache.delete(key)
    cache.set(key, value)
  }
  return value
}

/** Kinds an app's meta carries entries for that an add-on declared, under the add-on's own key. */
const ADDON_MERGED_KINDS = new Set<MetaOverrideKind>([
  'secret',
  'variable',
  'credential',
])

/**
 * The add-on translations that reach an app's own meta: an entry keyed
 * `<namespace>:<id>` takes the add-on's text for `<id>`; a secret, variable or
 * credential an add-on merged into the app takes it by its key; a scope tree
 * takes it from the add-on its `origin` names.
 */
/** Where each wired add-on's package lives on disk, by namespace. */
type AddonRoots = Record<string, { roots: string[]; package: string }>

const isFromAddon = (
  sourceFile: string,
  addon: AddonRoots[string] | undefined
) =>
  !!addon &&
  (addon.roots.some((root) => sourceFile.startsWith(root + sep)) ||
    sourceFile.includes(`${sep}node_modules${sep}${addon.package}${sep}`))

const addonOverridesFor = (
  kind: MetaOverrideKind,
  meta: Record<string, any>,
  overrides: MetaOverrides,
  addons: AddonsMetaRecord,
  roots: AddonRoots
): MetaOverrides | null => {
  const trees = overrides.addon
  if (!trees) return null
  const branch: Record<string, MetaOverrideEntry> = {}
  for (const [key, entry] of Object.entries(meta)) {
    const colon = key.indexOf(':')
    if (colon > 0) {
      const found = ownValue(
        ownValue(ownValue(trees, key.slice(0, colon)), kind),
        key.slice(colon + 1)
      )
      if (found) branch[key] = found
      continue
    }
    if (ADDON_MERGED_KINDS.has(kind)) {
      const sourceFile = entry?.sourceFile
      if (typeof sourceFile !== 'string') continue
      for (const [namespace, tree] of Object.entries(trees)) {
        if (!isFromAddon(sourceFile, roots[namespace])) continue
        const found = ownValue(ownValue(tree, kind), key)
        if (found) branch[key] = found
        break
      }
      continue
    }
    const origin = entry?.origin
    if (kind === 'scope' && origin?.kind === 'addon') {
      for (const [namespace, addon] of Object.entries(addons)) {
        const found =
          addon.package === origin.package &&
          ownValue(ownValue(ownValue(trees, namespace), kind), key)
        if (found) {
          branch[key] = found
          break
        }
      }
    }
  }
  return Object.keys(branch).length > 0
    ? ({ [kind]: branch } as MetaOverrides)
    : null
}

const overlayAppMeta = <T extends Record<string, any>>(
  kind: MetaOverrideKind,
  meta: T,
  overrides: MetaOverrides,
  addons: AddonsMetaRecord,
  roots: AddonRoots
): T =>
  applyMetaOverrides(
    kind,
    applyMetaOverrides(
      kind,
      meta,
      addonOverridesFor(kind, meta, overrides, addons, roots)
    ),
    overrides
  )

/**
 * A {@link MetaService} that reads the generated metadata from a `.pikku`
 * directory on local disk and caches each file after its first read. Missing
 * files are returned as empty metadata rather than errors. Used by the console
 * and dev tooling.
 */
export class LocalMetaService implements MetaService {
  public readonly basePath: string

  private httpMetaCache: HTTPWiringsMeta | null = null
  private webhookSourcesMetaCache: WebhookSourcesMeta | null = null
  private channelsMetaCache: ChannelsMeta | null = null
  private schedulerMetaCache: ScheduledTasksMeta | null = null
  private queueMetaCache: QueueWorkersMeta | null = null
  private cliMetaCache: CLIMeta | null = null
  private mcpMetaCache: MCPMeta | null = null
  private messagingMetaCache: MessagingMeta | null = null
  private rpcMetaCache: RPCMetaRecord | null = null
  private workflowMetaCache: WorkflowsMeta | null = null
  private virtualUsersMetaCache: Record<string, ResolvedVirtualUser> | null =
    null
  private virtualUserEnvironmentsMetaCache: Record<
    string,
    { production?: boolean }
  > | null = null
  private systemRolesMetaCache: SystemRoleDefinitionsMeta | null = null
  private scopesMetaCache: ScopeDefinitionsMeta | null = null
  private featureFlagsMetaCache: FeatureFlagDefinitionsMeta | null = null
  private analyticsMetaCache: AnalyticsEventsMeta | null = null
  private featuresMetaCache: FeaturesMeta | null = null
  private triggerMetaCache: TriggerMeta | null = null
  private triggerSourceMetaCache: TriggerSourceMeta | null = null
  private triggerDeclarationsMetaCache: TriggerDeclarationsMeta | null = null
  private functionsMetaCache: FunctionsMeta | null = null
  private servicesMetaCache: ServicesMetaRecord | null = null
  private secretsMetaCache: SecretDefinitionsMeta | null = null
  private credentialsMetaCache: CredentialDefinitionsMeta | null = null
  private variablesMetaCache: VariableDefinitionsMeta | null = null
  private outgoingWebhooksMetaCache: OutgoingWebhooksMeta | null = null
  private middlewareGroupsMetaCache: MiddlewareGroupsMeta | null = null
  private permissionsGroupsMetaCache: PermissionsGroupsMeta | null = null
  private agentsMetaCache: AgentsMeta | null = null
  private schemaCache = new Map<string, JSONSchema7>()
  private addonsMetaCache: Promise<AddonsMetaRecord> | null = null
  private metaOverridesCache = new Map<string, Promise<MetaOverrides>>()
  private localizedMetaCache = new Map<string, Promise<unknown>>()

  private warned = new Set<string>()

  constructor(
    basePath: string,
    private options: {
      strict?: boolean
      logger?: { warn(message: string): void }
    } = {}
  ) {
    this.basePath = basePath
  }

  private warnOnce(message: string) {
    if (this.warned.has(message)) return
    this.warned.add(message)
    this.options.logger?.warn(message)
  }

  private parseOverrides(content: string | null, from: string) {
    return parseJsonObject<MetaOverrides>(content, () =>
      this.warnOnce(
        `${from} is not a valid translation catalog (it must be a JSON object); showing the base language instead.`
      )
    )
  }

  async readFile(relativePath: string): Promise<string | null> {
    try {
      return await readFile(join(this.basePath, relativePath), 'utf-8')
    } catch (error) {
      if (
        this.options.strict &&
        (error as NodeJS.ErrnoException).code !== 'ENOENT'
      )
        throw error
      return null
    }
  }

  async readDir(relativePath: string): Promise<string[]> {
    try {
      return await readdir(join(this.basePath, relativePath))
    } catch (error) {
      if (
        this.options.strict &&
        (error as NodeJS.ErrnoException).code !== 'ENOENT'
      )
        throw error
      return []
    }
  }

  async readProjectFile(relativePath: string): Promise<string | null> {
    try {
      return await readFile(join(this.basePath, '..', relativePath), 'utf-8')
    } catch {
      return null
    }
  }

  // knowledge: decisions/internals/addon-package-roots-resolve-by-walking-node-module-search-paths.md
  private packageRootCache = new Map<string, string | null>()
  private resolvePackageRoot(packageName: string): string | null {
    const cached = this.packageRootCache.get(packageName)
    if (cached !== undefined) return cached
    let root: string | null = null
    try {
      const require = createRequire(join(this.basePath, '..', 'index.js'))
      for (const dir of require.resolve.paths(packageName) ?? []) {
        const candidate = join(dir, packageName)
        if (existsSync(join(candidate, 'package.json'))) {
          root = candidate
          break
        }
      }
    } catch {
      root = null
    }
    this.packageRootCache.set(packageName, root)
    return root
  }

  async readPackageFile(
    packageName: string,
    relativePath: string
  ): Promise<string | null> {
    const root = this.resolvePackageRoot(packageName)
    if (!root) return null
    try {
      return await readFile(join(root, '.pikku', relativePath), 'utf-8')
    } catch {
      return null
    }
  }

  async readPackageDir(
    packageName: string,
    relativePath: string
  ): Promise<string[]> {
    const root = this.resolvePackageRoot(packageName)
    if (!root) return []
    try {
      return await readdir(join(root, '.pikku', relativePath))
    } catch {
      return []
    }
  }

  clearCache(): void {
    this.httpMetaCache = null
    this.channelsMetaCache = null
    this.schedulerMetaCache = null
    this.queueMetaCache = null
    this.cliMetaCache = null
    this.mcpMetaCache = null
    this.messagingMetaCache = null
    this.rpcMetaCache = null
    this.workflowMetaCache = null
    this.virtualUsersMetaCache = null
    this.virtualUserEnvironmentsMetaCache = null
    this.systemRolesMetaCache = null
    this.scopesMetaCache = null
    this.featureFlagsMetaCache = null
    this.analyticsMetaCache = null
    this.featuresMetaCache = null
    this.triggerMetaCache = null
    this.triggerSourceMetaCache = null
    this.triggerDeclarationsMetaCache = null
    this.functionsMetaCache = null
    this.servicesMetaCache = null
    this.secretsMetaCache = null
    this.credentialsMetaCache = null
    this.variablesMetaCache = null
    this.outgoingWebhooksMetaCache = null
    this.webhookSourcesMetaCache = null
    this.middlewareGroupsMetaCache = null
    this.permissionsGroupsMetaCache = null
    this.agentsMetaCache = null
    this.schemaCache.clear()
    this.addonsMetaCache = null
    this.metaOverridesCache.clear()
    this.localizedMetaCache.clear()
  }

  private readAddonsMeta(): Promise<AddonsMetaRecord> {
    this.addonsMetaCache ??= this.readFile(
      'addon/pikku-addons-meta.gen.json'
    ).then((content) => parseJsonObject<AddonsMetaRecord>(content) ?? {})
    return this.addonsMetaCache
  }

  // knowledge: decisions/internals/meta-text-is-translated-by-per-locale-override-files.md
  private async readAddonOverrides(
    packageName: string,
    locale: string
  ): Promise<MetaOverrides | null> {
    for (const relativePath of [
      `../dist/.pikku/addon/i18n/${locale}.json`,
      `addon/i18n/${locale}.json`,
    ]) {
      const parsed = this.parseOverrides(
        await this.readPackageFile(packageName, relativePath),
        `${packageName} ${relativePath}`
      )
      if (parsed) return parsed
    }
    return null
  }

  async getMetaOverrides(locale: string): Promise<MetaOverrides> {
    const canonical = canonicalLocale(locale)
    if (!canonical) return {}
    let cached = lruGet(this.metaOverridesCache, canonical)
    if (!cached) {
      cached = this.loadMetaOverrides(canonical)
      lruSet(this.metaOverridesCache, canonical, cached, MAX_OVERRIDE_LOCALES)
    }
    return cached
  }

  private async loadMetaOverrides(locale: string): Promise<MetaOverrides> {
    const chain = localeFallbackChain(locale)
    const app = mergeMetaOverrides(
      ...(await Promise.all(
        chain.map(async (l) =>
          this.parseOverrides(
            await this.readFile(`i18n/${l}.json`),
            `i18n/${l}.json`
          )
        )
      ))
    )
    const addons = Object.entries(await this.readAddonsMeta()).filter(
      ([, addon]) => addon?.package && !addon.remote
    )
    if (addons.length === 0) return app
    const addonTrees: Record<string, MetaOverrides> = { ...app.addon }
    await Promise.all(
      addons.map(async ([namespace, addon]) => {
        const own = mergeMetaOverrides(
          ...(await Promise.all(
            chain.map((l) => this.readAddonOverrides(addon.package, l))
          ))
        )
        const merged = mergeMetaOverrides(app.addon?.[namespace], own)
        if (Object.keys(merged).length > 0) addonTrees[namespace] = merged
      })
    )
    return Object.keys(addonTrees).length > 0
      ? { ...app, addon: addonTrees }
      : app
  }

  private addonRoots(addons: AddonsMetaRecord): AddonRoots {
    const roots: AddonRoots = {}
    for (const [namespace, addon] of Object.entries(addons)) {
      const root = addon?.package
        ? this.resolvePackageRoot(addon.package)
        : null
      if (!root || !addon.package) continue
      const real = (() => {
        try {
          return realpathSync(root)
        } catch {
          return root
        }
      })()
      roots[namespace] = {
        roots: [...new Set([root, real])],
        package: addon.package,
      }
    }
    return roots
  }

  private localized<T extends Record<string, any>>(
    kind: MetaOverrideKind,
    locale: string,
    load: () => Promise<T>
  ): Promise<T> {
    const canonical = canonicalLocale(locale)
    if (!canonical) return load()
    const key = `${kind}\u0000${canonical}`
    let cached = lruGet(this.localizedMetaCache, key) as Promise<T> | undefined
    if (!cached) {
      cached = Promise.all([
        load(),
        this.getMetaOverrides(canonical),
        this.readAddonsMeta(),
      ]).then(([meta, overrides, addons]) =>
        overlayAppMeta(kind, meta, overrides, addons, this.addonRoots(addons))
      )
      lruSet(this.localizedMetaCache, key, cached, MAX_LOCALIZED_ENTRIES)
    }
    return cached
  }

  private async readMetaJson<T>(
    dir: string,
    baseName: string
  ): Promise<string | null> {
    const verbose = await this.readFile(`${dir}/${baseName}-verbose.gen.json`)
    if (verbose) return verbose
    const minimal = await this.readFile(`${dir}/${baseName}.gen.json`)
    if (minimal) return minimal
    return null
  }

  async getHttpMeta(): Promise<HTTPWiringsMeta> {
    if (this.httpMetaCache) return this.httpMetaCache

    const content = await this.readMetaJson('http', 'pikku-http-wirings-meta')
    this.httpMetaCache = content
      ? JSON.parse(content)
      : {
          get: {},
          post: {},
          put: {},
          delete: {},
          patch: {},
          head: {},
          options: {},
        }
    return this.httpMetaCache!
  }

  async getChannelsMeta(): Promise<ChannelsMeta> {
    if (this.channelsMetaCache) return this.channelsMetaCache

    const content = await this.readMetaJson('channel', 'pikku-channels-meta')
    this.channelsMetaCache = content ? JSON.parse(content) : {}
    return this.channelsMetaCache!
  }

  async getSchedulerMeta(): Promise<ScheduledTasksMeta> {
    if (this.schedulerMetaCache) return this.schedulerMetaCache

    const content = await this.readMetaJson(
      'scheduler',
      'pikku-schedulers-wirings-meta'
    )
    this.schedulerMetaCache = content ? JSON.parse(content) : {}
    return this.schedulerMetaCache!
  }

  async getQueueMeta(): Promise<QueueWorkersMeta> {
    if (this.queueMetaCache) return this.queueMetaCache

    const content = await this.readMetaJson(
      'queue',
      'pikku-queue-workers-wirings-meta'
    )
    this.queueMetaCache = content ? JSON.parse(content) : {}
    return this.queueMetaCache!
  }

  async getCliMeta(): Promise<CLIMeta> {
    if (this.cliMetaCache) return this.cliMetaCache

    const content = await this.readMetaJson('cli', 'pikku-cli-wirings-meta')
    this.cliMetaCache = content
      ? JSON.parse(content)
      : { programs: {}, renderers: {} }
    return this.cliMetaCache!
  }

  async getMcpMeta(): Promise<MCPMeta> {
    if (this.mcpMetaCache) return this.mcpMetaCache

    const content = await this.readMetaJson('mcp', 'pikku-mcp-wirings-meta')
    if (content) {
      const mcpData = JSON.parse(content)
      this.mcpMetaCache = {
        resources: mcpData.resourcesMeta || {},
        tools: mcpData.toolsMeta || {},
        prompts: mcpData.promptsMeta || {},
      }
    } else {
      this.mcpMetaCache = { resources: {}, tools: {}, prompts: {} }
    }
    return this.mcpMetaCache!
  }

  async getMessagingMeta(opts?: MetaLocaleOptions): Promise<MessagingMeta> {
    if (opts?.locale)
      return this.localized('messaging', opts.locale, () =>
        this.getMessagingMeta()
      )
    if (this.messagingMetaCache) return this.messagingMetaCache

    const content = await this.readMetaJson(
      'messaging',
      'pikku-messaging-wirings-meta'
    )
    this.messagingMetaCache = content ? JSON.parse(content) : {}
    return this.messagingMetaCache!
  }

  async getRpcMeta(): Promise<RPCMetaRecord> {
    if (this.rpcMetaCache) return this.rpcMetaCache

    try {
      const content = await this.readFile(
        'rpc/pikku-rpc-wirings-meta.internal.gen.json'
      )
      this.rpcMetaCache = content ? JSON.parse(content) : {}
      return this.rpcMetaCache!
    } catch (error) {
      console.error('Error reading RPC wirings metadata:', error)
      this.rpcMetaCache = {}
      return this.rpcMetaCache
    }
  }

  private async readWorkflowMetaDir(
    dir: string,
    into: WorkflowsMeta
  ): Promise<void> {
    const files = await this.readDir(dir)
    const jsonFiles = files.filter((f) => f.endsWith('.gen.json'))
    const verboseFiles = jsonFiles.filter((f) => f.includes('-verbose'))
    const minimalFiles = jsonFiles.filter((f) => !f.includes('-verbose'))
    const verboseNames = new Set(
      verboseFiles.map((f) => f.replace('-verbose.gen.json', ''))
    )
    const filesToRead = [
      ...verboseFiles,
      ...minimalFiles.filter(
        (f) => !verboseNames.has(f.replace('.gen.json', ''))
      ),
    ]

    await Promise.all(
      filesToRead.map(async (file) => {
        const content = await this.readFile(`${dir}/${file}`)
        if (!content && this.options.strict)
          throw new Error(
            `Missing or empty workflow metadata in ${dir}/${file}`
          )
        if (content) {
          const meta = JSON.parse(content)
          if (this.options.strict && !meta?.name)
            throw new Error(`Missing workflow name in ${dir}/${file}`)
          into[meta.name] = meta
        }
      })
    )
  }

  async getWorkflowMeta(opts?: MetaLocaleOptions): Promise<WorkflowsMeta> {
    if (opts?.locale)
      return this.localized('workflow', opts.locale, () =>
        this.getWorkflowMeta()
      )
    if (this.workflowMetaCache) return this.workflowMetaCache

    try {
      const result: WorkflowsMeta = {}
      // knowledge: decisions/internals/scenario-meta-lives-apart-from-app-meta-but-merges-when-read-off-disk.md
      await Promise.all([
        this.readWorkflowMetaDir('workflow/meta', result),
        this.readWorkflowMetaDir('scenarios/meta', result),
      ])

      this.workflowMetaCache = result
      return this.workflowMetaCache
    } catch (error) {
      if (this.options.strict) throw error
      console.error('Error reading Workflow wirings metadata:', error)
      this.workflowMetaCache = {}
      return this.workflowMetaCache
    }
  }

  async getVirtualUsersMeta(): Promise<Record<string, ResolvedVirtualUser>> {
    if (this.virtualUsersMetaCache) return this.virtualUsersMetaCache

    const content = await this.readFile('workflow/virtual-users.gen.json')
    this.virtualUsersMetaCache = content ? JSON.parse(content) : {}
    return this.virtualUsersMetaCache!
  }

  async getVirtualUserEnvironmentsMeta(): Promise<
    Record<string, { production?: boolean }>
  > {
    if (this.virtualUserEnvironmentsMetaCache)
      return this.virtualUserEnvironmentsMetaCache

    const content = await this.readFile(
      'workflow/virtual-user-environments.gen.json'
    )
    this.virtualUserEnvironmentsMetaCache = content ? JSON.parse(content) : {}
    return this.virtualUserEnvironmentsMetaCache!
  }

  async getSystemRolesMeta(
    opts?: MetaLocaleOptions
  ): Promise<SystemRoleDefinitionsMeta> {
    if (opts?.locale)
      return this.localized('role', opts.locale, () =>
        this.getSystemRolesMeta()
      )
    if (this.systemRolesMetaCache) return this.systemRolesMetaCache

    // Beside the scopes it is composed from, which is where codegen writes it.
    const content = await this.readFile('scopes/pikku-roles-meta.gen.json')
    this.systemRolesMetaCache = content ? JSON.parse(content) : {}
    return this.systemRolesMetaCache!
  }

  async getScopesMeta(opts?: MetaLocaleOptions): Promise<ScopeDefinitionsMeta> {
    if (opts?.locale)
      return this.localized('scope', opts.locale, () => this.getScopesMeta())
    if (this.scopesMetaCache) return this.scopesMetaCache

    const content = await this.readFile('scopes/pikku-scopes-meta.gen.json')
    this.scopesMetaCache = content ? JSON.parse(content) : {}
    return this.scopesMetaCache!
  }

  async getFeatureFlagsMeta(
    opts?: MetaLocaleOptions
  ): Promise<FeatureFlagDefinitionsMeta> {
    if (opts?.locale)
      return this.localized('flag', opts.locale, () =>
        this.getFeatureFlagsMeta()
      )
    if (this.featureFlagsMetaCache) return this.featureFlagsMetaCache

    // Beside the scopes their `anyOf` names, which is where codegen writes it.
    const content = await this.readFile('scopes/pikku-flags-meta.gen.json')
    this.featureFlagsMetaCache = content ? JSON.parse(content) : {}
    return this.featureFlagsMetaCache!
  }

  async getAnalyticsMeta(): Promise<AnalyticsEventsMeta> {
    if (this.analyticsMetaCache) return this.analyticsMetaCache

    const content = await this.readMetaJson('analytics', 'pikku-analytics-meta')
    this.analyticsMetaCache = content ? JSON.parse(content) : {}
    return this.analyticsMetaCache!
  }

  async getFeaturesMeta(): Promise<FeaturesMeta> {
    if (this.featuresMetaCache) return this.featuresMetaCache

    const content = await this.readFile('scenarios/features.gen.json')
    this.featuresMetaCache = content ? JSON.parse(content) : {}
    return this.featuresMetaCache!
  }

  async getTriggerMeta(opts?: MetaLocaleOptions): Promise<TriggerMeta> {
    if (opts?.locale)
      return this.localized('trigger', opts.locale, () => this.getTriggerMeta())
    if (this.triggerMetaCache) return this.triggerMetaCache

    const content = await this.readMetaJson(
      'trigger',
      'pikku-trigger-wirings-meta'
    )
    this.triggerMetaCache = content ? JSON.parse(content) : {}
    return this.triggerMetaCache!
  }

  async getTriggerSourceMeta(): Promise<TriggerSourceMeta> {
    if (this.triggerSourceMetaCache) return this.triggerSourceMetaCache

    const content = await this.readMetaJson(
      'trigger',
      'pikku-trigger-sources-meta'
    )
    this.triggerSourceMetaCache = content ? JSON.parse(content) : {}
    return this.triggerSourceMetaCache!
  }

  async getTriggerDeclarationsMeta(): Promise<TriggerDeclarationsMeta> {
    if (this.triggerDeclarationsMetaCache) {
      return this.triggerDeclarationsMetaCache
    }

    const content = await this.readMetaJson(
      'trigger',
      'pikku-trigger-declarations-meta'
    )
    const parsed = content ? JSON.parse(content) : {}
    this.triggerDeclarationsMetaCache = {
      disabledTriggers: parsed.disabledTriggers ?? [],
      listenerSources: parsed.listenerSources ?? [],
    }
    return this.triggerDeclarationsMetaCache
  }

  async getFunctionsMeta(opts?: MetaLocaleOptions): Promise<FunctionsMeta> {
    if (opts?.locale)
      return this.localized('function', opts.locale, () =>
        this.getFunctionsMeta()
      )
    if (this.functionsMetaCache) return this.functionsMetaCache

    const [content, scenarioContent] = await Promise.all([
      this.readMetaJson('function', 'pikku-functions-meta'),
      this.readMetaJson('scenarios', 'pikku-scenario-functions-meta'),
    ])
    this.functionsMetaCache = {
      ...(content ? JSON.parse(content) : {}),
      ...(scenarioContent ? JSON.parse(scenarioContent) : {}),
    }
    return this.functionsMetaCache!
  }

  async getMiddlewareGroupsMeta(): Promise<MiddlewareGroupsMeta> {
    if (this.middlewareGroupsMetaCache) return this.middlewareGroupsMetaCache

    const content = await this.readMetaJson(
      'middleware',
      'pikku-middleware-groups-meta'
    )
    this.middlewareGroupsMetaCache = content
      ? JSON.parse(content)
      : { definitions: {}, instances: {}, httpGroups: {}, tagGroups: {} }
    return this.middlewareGroupsMetaCache!
  }

  async getPermissionsGroupsMeta(): Promise<PermissionsGroupsMeta> {
    if (this.permissionsGroupsMetaCache) return this.permissionsGroupsMetaCache

    const content = await this.readMetaJson(
      'permissions',
      'pikku-permissions-groups-meta'
    )
    this.permissionsGroupsMetaCache = content
      ? JSON.parse(content)
      : { definitions: {} }
    return this.permissionsGroupsMetaCache!
  }

  async getAgentsMeta(): Promise<AgentsMeta> {
    if (this.agentsMetaCache) return this.agentsMetaCache

    const content = await this.readMetaJson('agent', 'pikku-agent-wirings-meta')
    if (content) {
      const parsed = JSON.parse(content)
      this.agentsMetaCache = parsed.agentsMeta || parsed
    } else {
      this.agentsMetaCache = {}
    }
    return this.agentsMetaCache!
  }

  async getSecretsMeta(
    opts?: MetaLocaleOptions
  ): Promise<SecretDefinitionsMeta> {
    if (opts?.locale)
      return this.localized('secret', opts.locale, () => this.getSecretsMeta())
    if (this.secretsMetaCache) return this.secretsMetaCache

    const content = await this.readFile('secrets/pikku-secrets-meta.gen.json')
    this.secretsMetaCache = content ? JSON.parse(content) : {}
    return this.secretsMetaCache!
  }

  async getCredentialsMeta(
    opts?: MetaLocaleOptions
  ): Promise<CredentialDefinitionsMeta> {
    if (opts?.locale)
      return this.localized('credential', opts.locale, () =>
        this.getCredentialsMeta()
      )
    if (this.credentialsMetaCache) return this.credentialsMetaCache

    const content = await this.readFile(
      'credentials/pikku-credentials-meta.gen.json'
    )
    this.credentialsMetaCache = content ? JSON.parse(content) : {}
    return this.credentialsMetaCache!
  }

  async getVariablesMeta(
    opts?: MetaLocaleOptions
  ): Promise<VariableDefinitionsMeta> {
    if (opts?.locale)
      return this.localized('variable', opts.locale, () =>
        this.getVariablesMeta()
      )
    if (this.variablesMetaCache) return this.variablesMetaCache

    const content = await this.readFile(
      'variables/pikku-variables-meta.gen.json'
    )
    this.variablesMetaCache = content ? JSON.parse(content) : {}
    return this.variablesMetaCache!
  }

  async getOutgoingWebhooksMeta(): Promise<OutgoingWebhooksMeta> {
    if (this.outgoingWebhooksMetaCache) return this.outgoingWebhooksMetaCache

    const content = await this.readFile(
      'webhooks/pikku-outgoing-webhooks-meta.gen.json'
    )
    this.outgoingWebhooksMetaCache = content ? JSON.parse(content) : {}
    return this.outgoingWebhooksMetaCache!
  }

  async getWebhookSourcesMeta(): Promise<WebhookSourcesMeta> {
    if (this.webhookSourcesMetaCache) return this.webhookSourcesMetaCache

    const content = await this.readFile(
      'webhooks/pikku-webhook-sources-meta.gen.json'
    )
    this.webhookSourcesMetaCache = content ? JSON.parse(content) : {}
    return this.webhookSourcesMetaCache!
  }

  async getServicesMeta(): Promise<ServicesMetaRecord> {
    if (this.servicesMetaCache) return this.servicesMetaCache

    try {
      const files = await this.readDir('services')
      const jsonFiles = files.filter((f) => f.endsWith('.gen.json'))

      const result: ServicesMetaRecord = {}
      await Promise.all(
        jsonFiles.map(async (file) => {
          const content = await this.readFile(`services/${file}`)
          if (content) {
            const meta: ServiceMeta = JSON.parse(content)
            result[meta.name] = meta
          }
        })
      )

      this.servicesMetaCache = result
      return this.servicesMetaCache
    } catch (error) {
      console.error('Error reading Services metadata:', error)
      this.servicesMetaCache = {}
      return this.servicesMetaCache
    }
  }

  async getSchema(schemaName: string): Promise<JSONSchema7 | null> {
    if (this.schemaCache.has(schemaName)) {
      return this.schemaCache.get(schemaName)!
    }

    if (!/^[a-zA-Z0-9_\-\.]+$/.test(schemaName)) {
      return null
    }

    try {
      const content = await this.readFile(
        `schemas/schemas/${schemaName}.schema.json`
      )
      if (!content) return null
      const schema = JSON.parse(content) as JSONSchema7
      this.schemaCache.set(schemaName, schema)
      return schema
    } catch (error) {
      console.error(`Error reading schema ${schemaName}:`, error)
      return null
    }
  }

  async getSchemas(
    schemaNames: string[]
  ): Promise<Record<string, JSONSchema7 | null>> {
    const results: Record<string, JSONSchema7 | null> = {}
    await Promise.all(
      schemaNames.map(async (name) => {
        results[name] = await this.getSchema(name)
      })
    )
    return results
  }
}
