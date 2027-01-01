import { pikkuState } from '../../pikku-state.js'
import type { CredentialOverrides } from '../credential/credential-overrides.js'
import { getTagGroups } from '../../utils.js'
import type { CorePikkuMiddleware } from '../../middleware/middleware.types.js'
import type { AddonInstance } from './addon-runner.js'
import { AddonUsesShadowedError } from './addon-reach.js'
/**
 * Options for `wireAddon`: the instance name, its package, and what the consuming app grants it
 * (auth, scopes, exposed functions, secret/credential/content access and overrides).
 */
export type WireAddonConfig = {
  /** How this instance is addressed. One package may be wired more than once, and the name is what tells the instances apart. */
  name: string
  /** The npm package the addon ships in. */
  package: string
  /** Where to reach the addon when it runs as its own service rather than in-process. */
  rpcEndpoint?: string
  /** Requires a session for every function in the addon, whatever each one declares. Gates an addon whose functions are individually open. */
  auth?: boolean
  /**
   * Offers the addon's functions to MCP clients as tools, without wiring each
   * one. `true` offers every function the addon itself declared `mcp: true`; a
   * list names the functions to offer, whether or not the addon declared them,
   * and is typed against the addon's function names.
   */
  mcp?: boolean | string[]
  /**
   * Which of the addon's functions `rpc.exposed` may call, under
   * `<name>:<function>`. Only functions the addon itself declared
   * `expose: true` can ever be exposed: `true` exposes all of them, a list
   * only those it names, and unset or `false` none. A listed function the
   * addon did not declare stays unexposed.
   *
   * knowledge: decisions/security/wire-addon-expose-selects-the-rpc-surface.md
   */
  expose?: boolean | string[]
  /**
   * Serves this addon's MCP tools on an endpoint of their own rather than
   * folding them into the project's single `/mcp`. `true` mounts them at
   * `/mcp/<name>`; a string is the path, used as given.
   *
   * This is what lets one project expose several connectors: each wired
   * instance becomes its own MCP server, with its own tool list, so a client
   * pointed at one never sees another's tools. Leaving it unset keeps the
   * addon's tools on the shared endpoint, which is where they have always
   * been.
   */
  mcpEndpoint?: boolean | string
  /** Filters this addon in and out of a build (see the `tags` option on `pikku all`), and at runtime is added to every one of its functions' tags, so tag-resolved middleware and permissions apply. */
  tags?: string[]
  /**
   * Mounts the screens the addon ships (see `definePlugin`) in the host, each at
   * the path its `scope` gives it. Without it the addon's screens are ignored.
   * The package must declare at least one, or `pikku all` rejects the wiring.
   */
  ui?: boolean
  /** Required of every function in the addon, on top of the function's own. */
  scopes?: string[]
  /**
   * The other addons this one may call, as `{ '<alias>': '<name>' }`: the name
   * the addon calls another by, and the name that addon is wired under in this
   * app — by `wireAddon` or `wireRemoteAddon`, either serves. The alias is the
   * one the addon's package.json declares under `pikku.uses`
   * (`{ "stripe": "@acme/addon-stripe@^1.0.0" }`), or, for an addon that lists
   * plain names, the package name itself. The addon calls
   * `'<alias>:<function>'`; anything it did not declare, or this app did not
   * map, is refused, whatever else the app has wired.
   */
  uses?: Record<string, string>
  /** Points a secret the addon reads at a different key in this deployment, so two instances can hold different credentials. */
  secretOverrides?: Record<string, string>
  /** Points a variable the addon reads at a different key in this deployment. */
  variableOverrides?: Record<string, string>
  /**
   * Points a credential the addon reads at a different key in this deployment,
   * and — in the object form — decides whether it is per-user or
   * deployment-wide. An addon declares a default; the wiring decides.
   */
  credentialOverrides?: CredentialOverrides
  /** Extra secrets this instance may read, named as the addon reads them — the scope check runs before `secretOverrides` renames them. */
  secretGrants?: string[]
  /** Credentials this instance may read on top of the ones it declared. */
  credentialGrants?: string[]
  /** Variables this instance may read on top of the ones it declared. */
  variableGrants?: string[]
  /**
   * Functions this instance may run as steps of a workflow that calls it, on top
   * of its own and those of the addons in `uses`: `'chargeCustomer'` for one of
   * the app, `'mail:send'` for one of an addon as it is wired here.
   * `flow:fanout` needs the function it runs for every item.
   */
  functionGrants?: string[]
  /** Primitive export → local addon namespaces trusted to register values
   * with this instance. For example { defineDetector: ['finance'] }. */
  registrations?: Record<string, readonly string[]>
  /** Hands over the whole `VariablesService` unscoped. The value is the reason, recorded in the deploy manifest. */
  globalVariables?: string
  /** Hands over the whole `SecretService` unscoped. The value is the reason, recorded in the deploy manifest. */
  globalSecrets?: string
  /**
   * Hands this instance the whole `CredentialService` instead of one narrowed
   * to the credentials it declared. The value is the reason, recorded in the
   * deploy manifest, and only the consuming app can grant it.
   */
  globalCredentials?: string
  /**
   * The folder of the content store this instance owns. Everything it stores
   * lands under it and it cannot see past it. Defaults to `name`.
   */
  contentBucket?: string
  /**
   * Paths outside its own folder this instance may use, by path prefix:
   * `read` allows reads and signed downloads, `write` adds uploads, writes and
   * deletes. The longest matching prefix decides. The addon names a granted
   * path by starting its bucket with `@`.
   */
  contentGrants?: Record<string, 'read' | 'write'>
  /** Hands over the whole `ContentService` unscoped. The value is the reason, recorded in the deploy manifest. */
  globalContent?: string
}

/**
 * Installs an addon into this project: its functions, wirings and scopes become
 * part of the app, under the namespace and options given here.
 *
 * @example snippet: addonWiring
 */
export const wireAddon = (config: WireAddonConfig): void => {
  const shadowed = config.uses?.[config.name]
  if (shadowed !== undefined && shadowed !== config.name) {
    throw new AddonUsesShadowedError(config.name, shadowed)
  }
  pikkuState(null, 'addons', 'packages').set(config.name, {
    package: config.package,
    rpcEndpoint: config.rpcEndpoint,
    auth: config.auth,
    tags: config.tags,
    ...(config.expose !== undefined ? { expose: config.expose } : {}),
    ...(config.scopes ? { scopes: config.scopes } : {}),
    ...(config.uses ? { uses: config.uses } : {}),
    ...(config.secretOverrides
      ? { secretOverrides: config.secretOverrides }
      : {}),
    ...(config.variableOverrides
      ? { variableOverrides: config.variableOverrides }
      : {}),
    ...(config.credentialOverrides
      ? { credentialOverrides: config.credentialOverrides }
      : {}),
    ...(config.secretGrants ? { secretGrants: config.secretGrants } : {}),
    ...(config.credentialGrants
      ? { credentialGrants: config.credentialGrants }
      : {}),
    ...(config.variableGrants ? { variableGrants: config.variableGrants } : {}),
    ...(config.registrations ? { registrations: config.registrations } : {}),
    ...(config.functionGrants ? { functionGrants: config.functionGrants } : {}),
    ...(config.globalVariables
      ? { globalVariables: config.globalVariables }
      : {}),
    ...(config.globalSecrets ? { globalSecrets: config.globalSecrets } : {}),
    ...(config.globalCredentials
      ? { globalCredentials: config.globalCredentials }
      : {}),
    ...(config.contentBucket ? { contentBucket: config.contentBucket } : {}),
    ...(config.contentGrants ? { contentGrants: config.contentGrants } : {}),
    ...(config.globalContent ? { globalContent: config.globalContent } : {}),
  })
}

/**
 * Whether `rpc.exposed` may reach an addon function through the instance that
 * resolved it. Both sides must agree: the addon declares the function
 * `expose: true`, and the wiring opts in with `true` or a list naming it.
 *
 * knowledge: decisions/security/wire-addon-expose-selects-the-rpc-surface.md
 */
export const isAddonFunctionExposed = (
  expose: boolean | string[] | undefined,
  functionName: string,
  declaredExpose: boolean | undefined
): boolean => {
  if (declaredExpose !== true) {
    return false
  }
  if (Array.isArray(expose)) {
    return expose.includes(functionName)
  }
  return expose === true
}

/**
 * The addon configs a running function is governed by: the named instance when
 * the caller resolved one, every instance of the package otherwise.
 *
 * knowledge: decisions/security/addon-scopes-are-resolved-where-the-function-runs.md
 */
const governingAddonConfigs = (
  packageName: string | null,
  namespace?: string
) => {
  if (!packageName) {
    return []
  }

  const addons = pikkuState(null, 'addons', 'packages')
  if (!addons) {
    return []
  }

  if (namespace) {
    const config = addons.get(namespace)
    if (config?.package === packageName) {
      return [config]
    }
  }

  return [...addons.values()].filter(
    (config) => config?.package === packageName
  )
}

const unionOf = (
  packageName: string | null,
  namespace: string | undefined,
  field: 'scopes' | 'tags'
): string[] => {
  const values = new Set<string>()
  for (const config of governingAddonConfigs(packageName, namespace)) {
    for (const value of config[field] ?? []) {
      values.add(value)
    }
  }
  return [...values]
}

/**
 * knowledge: decisions/security/addon-scopes-are-resolved-where-the-function-runs.md
 */
export const resolveAddonScopes = (
  packageName: string | null,
  namespace?: string
): string[] => unionOf(packageName, namespace, 'scopes')

/**
 * knowledge: decisions/security/addon-auth-and-tags-only-tighten.md
 */
export const resolveAddonTags = (
  packageName: string | null,
  namespace?: string
): string[] => unionOf(packageName, namespace, 'tags')

/**
 * True when any governing instance requires a session. `auth: false` is not
 * honoured here — on a direct wiring it would weaken the wiring's own gate.
 *
 * knowledge: decisions/security/addon-auth-and-tags-only-tighten.md
 */
export const resolveAddonAuth = (
  packageName: string | null,
  namespace?: string
): boolean =>
  governingAddonConfigs(packageName, namespace).some(
    (config) => config.auth === true
  )

/**
 * The package a namespaced function id belongs to, and the name that package
 * publishes it under.
 *
 * A wiring that points at an addon function through `ref('ns:fn')` records
 * `ns:fn` as its own function id — the same id every other wire type records —
 * but the addon publishes its metadata under the bare `fn`, in its own package
 * state. Without this the wire finds the function it registered and no metadata
 * to run it by.
 *
 * The wiring itself stays the consuming app's, so `packageName` is the package
 * the *wire* runs in, not the target's: it is null for a `ref()` the app wired,
 * and only narrows the lookup when a wire really does run inside the addon.
 */
export const resolveAddonFunctionTarget = (
  funcName: string,
  packageName: string | null
): {
  packageName: string
  localName: string
  instance: AddonInstance
} | null => {
  const separator = funcName.indexOf(':')
  if (separator === -1) {
    return null
  }
  const namespace = funcName.slice(0, separator)
  const config = pikkuState(null, 'addons', 'packages').get(namespace)
  if (!config) {
    return null
  }
  if (packageName && config.package !== packageName) {
    return null
  }
  return {
    packageName: config.package,
    localName: funcName.slice(separator + 1),
    // The instance, not just its package: everything the consuming app lent
    // this addon — `secretOverrides`, grants, the scoping opt-outs — hangs off
    // here, and a caller that only learns the package runs the function with
    // none of it. The namespace is the map key rather than a field on the
    // stored config, so it is put back on the way out.
    instance: { namespace, ...config },
  }
}

/**
 * Addon tags name middleware the *consuming app* registered, so they resolve
 * against the root tag groups rather than the addon package's own.
 *
 * knowledge: decisions/security/addon-auth-and-tags-only-tighten.md
 */
export const resolveAddonTagMiddleware = (
  packageName: string | null,
  namespace?: string
): CorePikkuMiddleware[] => {
  const tags = resolveAddonTags(packageName, namespace)
  if (tags.length === 0) {
    return []
  }

  const tagGroups = pikkuState(null, 'middleware', 'tagGroup')
  return tags.flatMap(
    (tag) => getTagGroups(tagGroups, tag).flat() as CorePikkuMiddleware[]
  )
}
