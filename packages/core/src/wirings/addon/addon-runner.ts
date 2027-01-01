import {
  bindRegistrations,
  withRegistrationLock,
} from './addon-registrations.js'
import { pikkuState } from '../../pikku-state.js'
import type {
  CoreConfig,
  CoreSingletonServices,
} from '../../types/core.types.js'
import type { SecretService } from '../../services/secret-service.js'
import { ScopedSecretService } from '../../services/scoped-secret-service.js'
import { ScopedVariablesService } from '../../services/scoped-variables-service.js'
import { ScopedCredentialService } from '../../services/scoped-credential-service.js'
import { ScopedContentService } from '../../services/scoped-content-service.js'
import { ScopedCacheService } from '../../services/scoped-cache-service.js'
import {
  bindAddonNamedServices,
  namedProvidersFor,
} from './addon-named-services.js'
import type { CredentialOverrides } from '../credential/credential-overrides.js'
import type { VariablesService } from '../../services/variables-service.js'
import type { SendWebhookInput } from '../../services/webhook-service.js'

export type AddonInstance = {
  namespace: string
  secretOverrides?: Record<string, string>
  variableOverrides?: Record<string, string>
  credentialOverrides?: CredentialOverrides
  /** Set by the consuming app: secrets it lends this instance, as the addon names them. */
  secretGrants?: string[]
  /** Set by the consuming app: credentials it lends this instance, as the addon names them. */
  credentialGrants?: string[]
  /** Set by the consuming app: variables it lends this instance, as the addon names them. */
  variableGrants?: string[]
  /** Set by the consuming app to opt this instance out of secret scoping. */
  globalSecrets?: string
  /** Set by the consuming app to opt this instance out of variable scoping. */
  globalVariables?: string
  /** Set by the consuming app to opt this instance out of credential scoping. */
  globalCredentials?: string
  /** Set by the consuming app: the folder of the content store this instance owns. */
  contentBucket?: string
  /** Set by the consuming app: paths outside its folder this instance may read or write. */
  contentGrants?: Record<string, 'read' | 'write'>
  /** Set by the consuming app to opt this instance out of content scoping. */
  globalContent?: string
}

/**
 * What the addon declared, plus what the host lent it. Scoping runs outside the
 * aliaser, so every name here is the one the addon reads — which is why an
 * override's *key* grants, and its value does not.
 */
const allowedNames = (
  declared: string[] | null | undefined,
  grants: string[] | undefined,
  overrides: Record<string, unknown> | undefined
): Set<string> =>
  new Set([
    ...(declared ?? []),
    ...(grants ?? []),
    ...Object.keys(overrides ?? {}),
  ])

/** The credentials an addon may read, as it names them. */
export const allowedCredentials = (
  packageName: string,
  addonInstance: AddonInstance | undefined
): Set<string> =>
  allowedNames(
    Object.keys(pikkuState(packageName, 'package', 'credentialsMeta') ?? {}),
    addonInstance?.credentialGrants,
    addonInstance?.credentialOverrides
  )

const aliasSecretService = (
  secrets: SecretService,
  overrides: Record<string, string>
): SecretService => {
  const map = (key: string) => overrides[key] ?? key
  return {
    getSecret: <T = string>(key: string) => secrets.getSecret<T>(map(key)),
    hasSecret: (key: string) => secrets.hasSecret(map(key)),
    setSecret: (key: string, value: unknown) =>
      secrets.setSecret(map(key), value),
    deleteSecret: (key: string) => secrets.deleteSecret(map(key)),
    getSecrets: async (keys) => {
      const result = await secrets.getSecrets(keys.map(map))
      const out: Record<string, unknown> = {}
      for (const logical of keys) {
        const real = map(logical)
        if (real in result)
          out[logical] = (result as Record<string, unknown>)[real]
      }
      return out as never
    },
  }
}

const aliasVariablesService = (
  variables: VariablesService,
  overrides: Record<string, string>
): VariablesService => {
  const aliases = new Map(Object.entries(overrides))
  const map = (name: string) => aliases.get(name) ?? name
  const remapAll = (raw: Record<string, string | undefined>) => {
    const values = new Map(Object.entries(raw))
    for (const [logical, target] of aliases) {
      if (Object.hasOwn(raw, target)) values.set(logical, raw[target])
      else values.delete(logical)
    }
    return Object.fromEntries(values)
  }
  return {
    get: <T = string>(name: string) => variables.get<T>(map(name)),
    getVariables: (names) => {
      const result = variables.getVariables(names.map(map) as never)
      const remap = (r: Record<string, unknown>) => {
        const out: Record<string, unknown> = {}
        for (const logical of names) {
          const real = map(logical)
          if (real in r) out[logical] = r[real]
        }
        return out
      }
      return result instanceof Promise
        ? (result.then(remap) as never)
        : (remap(result as Record<string, unknown>) as never)
    },
    getAll: () => {
      const result = variables.getAll()
      return result instanceof Promise
        ? result.then(remapAll)
        : remapAll(result)
    },
    set: (name: string, value: unknown) => variables.set(map(name), value),
    has: (name: string) => variables.has(map(name)),
    delete: (name: string) => variables.delete(map(name)),
  }
}

export const findAddonNamespaceForPackage = (
  packageName: string
): string | null => {
  const addons = pikkuState(null, 'addons', 'packages')
  if (!addons) return null
  for (const [namespace, cfg] of addons.entries()) {
    if (cfg?.package === packageName) return namespace
  }
  return null
}

const wrapWorkflowServiceForPackage = <T extends object>(
  service: T,
  packageName: string,
  namespace: string | null
): T => {
  return new Proxy(service, {
    get(target, prop, receiver) {
      if (prop === 'startWorkflow' || prop === 'runToCompletion') {
        const original = Reflect.get(target, prop, receiver) as Function
        return function (this: any, name: string, ...rest: any[]) {
          if (typeof name === 'string' && !name.includes(':')) {
            const ns = namespace ?? findAddonNamespaceForPackage(packageName)
            if (ns) {
              name = `${ns}:${name}`
            }
          }
          return original.call(this, name, ...rest)
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })
}

const scopedWebhookServices = new WeakSet<object>()

/** An addon names its outgoing events locally; they leave as `<instance>:<event>`. */
const scopeWebhookService = <T extends object>(
  service: T,
  namespace: string
): T => {
  if (scopedWebhookServices.has(service)) return service
  const scoped = new Proxy(service, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (prop !== 'send' || typeof value !== 'function') return value
      return function (this: any, input: SendWebhookInput, ...rest: any[]) {
        return value.call(
          this,
          input?.event && !input.event.startsWith(`${namespace}:`)
            ? { ...input, event: `${namespace}:${input.event}` }
            : input,
          ...rest
        )
      }
    },
  })
  scopedWebhookServices.add(scoped)
  return scoped
}

const authFromAppServices = () => {
  const auth = pikkuState(null, 'package', 'singletonServices')?.auth
  if (typeof auth !== 'function') {
    throw new Error(
      'auth was called before the app had finished creating its singleton services'
    )
  }
  return auth()
}

/** A package name as one path or key segment, for an addon wired without a namespace. */
const addonFolder = (packageName: string): string =>
  packageName.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')

// Addons can publish application events. Only the host controls the relay.
export function withoutRelayAccess(
  services: CoreSingletonServices,
  host: CoreSingletonServices = services
): CoreSingletonServices {
  if (!('clusterRelay' in services) && !host.clusterRelay) return services
  const { clusterRelay: _relay, ...rest } = services
  // A host can also expose a singleton under an application-specific key.
  for (const [key, value] of Object.entries(rest)) {
    if (value && value === host.clusterRelay) Reflect.deleteProperty(rest, key)
  }
  return rest
}

/**
 * What a factory built while a named service had no provider, per registration,
 * so a later call only does the binding again. Concurrent first calls can each
 * run the factory.
 */
const awaitingProvider = new WeakMap<
  object,
  Map<string, CoreSingletonServices>
>()

export const getOrCreatePackageSingletonServices = async (
  packageName: string,
  parentServices: CoreSingletonServices,
  addonInstance?: AddonInstance
): Promise<CoreSingletonServices> => {
  addonInstance ??= addonInstanceForNamespace(
    findAddonNamespaceForPackage(packageName) ?? undefined,
    packageName
  )
  const cacheKey = addonInstance?.namespace ?? packageName

  const cachedServices = pikkuState(cacheKey, 'package', 'singletonServices')
  if (cachedServices) {
    return withoutRelayAccess(cachedServices)
  }

  const wiring = pikkuState(null, 'addons', 'packages').get(cacheKey)
  const registrations =
    wiring?.package === packageName ? wiring.registrations : undefined
  const build = () =>
    createPackageServices(
      packageName,
      parentServices,
      addonInstance,
      cacheKey,
      registrations
    )
  return registrations
    ? withRegistrationLock(registrations, cacheKey, build)
    : build()
}

const createPackageServices = async (
  packageName: string,
  parentServices: CoreSingletonServices,
  addonInstance: AddonInstance | undefined,
  cacheKey: string,
  registrations?: Record<string, readonly string[]>
): Promise<CoreSingletonServices> => {
  const factories = pikkuState(packageName, 'package', 'factories')
  const bindNamedServices = pikkuState(
    packageName,
    'package',
    'bindNamedServices'
  )

  let existingServices = namedProvidersFor(
    withoutRelayAccess(parentServices),
    bindNamedServices,
    pikkuState(null, 'package', 'singletonServices')
  )
  if (
    typeof existingServices.auth !== 'function' &&
    pikkuState(null, 'package', 'authFactory')
  ) {
    existingServices = { ...existingServices, auth: authFromAppServices }
  }
  if (addonInstance?.secretOverrides && parentServices.secrets) {
    existingServices = {
      ...existingServices,
      secrets: aliasSecretService(
        parentServices.secrets,
        addonInstance.secretOverrides
      ),
    }
  }
  if (addonInstance?.variableOverrides && parentServices.variables) {
    existingServices = {
      ...existingServices,
      variables: aliasVariablesService(
        parentServices.variables,
        addonInstance.variableOverrides
      ),
    }
  }
  if (!addonInstance?.globalSecrets && existingServices.secrets) {
    existingServices = {
      ...existingServices,
      secrets: new ScopedSecretService(
        existingServices.secrets,
        allowedNames(
          pikkuState(packageName, 'package', 'declaredSecrets'),
          addonInstance?.secretGrants,
          addonInstance?.secretOverrides
        )
      ),
    }
  }
  if (!addonInstance?.globalVariables && existingServices.variables) {
    existingServices = {
      ...existingServices,
      variables: new ScopedVariablesService(
        existingServices.variables,
        allowedNames(
          pikkuState(packageName, 'package', 'declaredVariables'),
          addonInstance?.variableGrants,
          addonInstance?.variableOverrides
        )
      ),
    }
  }
  if (!addonInstance?.globalCredentials && existingServices.credentialService) {
    existingServices = {
      ...existingServices,
      credentialService: new ScopedCredentialService(
        existingServices.credentialService,
        allowedCredentials(packageName, addonInstance)
      ),
    }
  }

  const namespace =
    addonInstance?.namespace ?? findAddonNamespaceForPackage(packageName)
  if (!addonInstance?.globalContent && existingServices.content) {
    existingServices = {
      ...existingServices,
      content: new ScopedContentService(
        existingServices.content,
        addonInstance?.contentBucket ?? namespace ?? addonFolder(packageName),
        addonInstance?.contentGrants
      ),
    }
  }
  if (
    existingServices.cache &&
    pikkuState(packageName, 'package', 'requiredParentServices')?.includes(
      'cache'
    )
  ) {
    existingServices = {
      ...existingServices,
      cache: new ScopedCacheService(
        existingServices.cache,
        namespace ?? addonFolder(packageName)
      ),
    }
  }
  if (namespace && existingServices.webhookService) {
    existingServices = {
      ...existingServices,
      webhookService: scopeWebhookService(
        existingServices.webhookService,
        namespace
      ),
    }
  }

  const factory = factories?.createSingletonServices
  if (registrations && !factory)
    throw new Error(
      `Addon '${cacheKey}' needs a service factory for registrations`
    )
  if (!factory && !bindNamedServices) return existingServices

  let built = factories && awaitingProvider.get(factories)?.get(cacheKey)
  if (factory && !built) {
    let config: CoreConfig = existingServices.config
    if (factories.createConfig) {
      config = await factories.createConfig(existingServices.variables)
    }

    built = withoutRelayAccess(
      await factory(config, existingServices),
      parentServices
    )

    if (registrations)
      await bindRegistrations(packageName, registrations, built)

    if (built.workflowService && typeof built.workflowService === 'object') {
      built.workflowService = wrapWorkflowServiceForPackage(
        built.workflowService as object,
        packageName,
        addonInstance?.namespace ?? null
      ) as typeof built.workflowService
    }

    // knowledge: decisions/internals/an-addon-always-runs-under-the-app-tracer.md
    if (existingServices.tracer) {
      built.tracer = existingServices.tracer
    } else {
      delete built.tracer
    }

    if (namespace && built.webhookService) {
      built.webhookService = scopeWebhookService(
        built.webhookService,
        namespace
      )
    }
  }

  let packageServices = built ?? existingServices
  if (bindNamedServices) {
    const { bound, complete } = await bindAddonNamedServices(
      packageServices,
      existingServices,
      bindNamedServices
    )
    if (!complete) {
      if (factories && built) {
        const waiting = awaitingProvider.get(factories) ?? new Map()
        awaitingProvider.set(factories, waiting.set(cacheKey, built))
      }
      return bound
    }
    packageServices = bound
  }

  pikkuState(cacheKey, 'package', 'singletonServices', packageServices)

  return packageServices
}

export const addonInstanceForNamespace = (
  namespace: string | undefined,
  expectedPackage: string
): AddonInstance | undefined => {
  if (!namespace) return undefined
  const cfg = pikkuState(null, 'addons', 'packages').get(namespace)
  if (!cfg || cfg.package !== expectedPackage) return undefined
  return {
    namespace,
    secretOverrides: cfg.secretOverrides,
    variableOverrides: cfg.variableOverrides,
    credentialOverrides: cfg.credentialOverrides,
    secretGrants: cfg.secretGrants,
    credentialGrants: cfg.credentialGrants,
    variableGrants: cfg.variableGrants,
    globalSecrets: cfg.globalSecrets,
    globalVariables: cfg.globalVariables,
    globalCredentials: cfg.globalCredentials,
    contentBucket: cfg.contentBucket,
    contentGrants: cfg.contentGrants,
    globalContent: cfg.globalContent,
  }
}
