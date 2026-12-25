import type { CoreSingletonServices } from '../../types/core.types.js'

/** A registry of named definitions keeps the provider it wraps under this. */
const NAMED_PROVIDER = Symbol.for('pikku.namedProvider')

const NAMED_SERVICES = {
  graph: 'Named graphs require a graph service',
  timeSeries: 'Named time series require a timeSeries service',
} as const

export type NamedServiceName = keyof typeof NAMED_SERVICES

/** Binds an addon's own definitions of one service to its provider. */
export type NamedServiceBinders = Partial<
  Record<NamedServiceName, (provider: any) => Promise<Record<string, unknown>>>
>

const names = Object.keys(NAMED_SERVICES) as NamedServiceName[]

type NamedProviders = Partial<
  Record<NamedServiceName, { [NAMED_PROVIDER]?: object }>
>

/** Stand in where an addon names a service nobody supplies. */
const missing = new WeakSet<object>()

// Looking at the services must not throw, only using one that is not there.
const missingProvider = (message: string) => {
  const provider = new Proxy(
    {},
    {
      get(target, property) {
        // A temporal graph looks for its store when it is bound, not when used.
        if (property === 'temporal') return missingProvider(message)
        if (
          typeof property === 'symbol' ||
          property === 'then' ||
          property === 'toJSON' ||
          property in target
        ) {
          return Reflect.get(target, property)
        }
        throw new Error(message)
      },
    }
  )
  missing.add(provider)
  return provider
}

const providerOf = (service: object | undefined) => {
  let provider: { [NAMED_PROVIDER]?: object } | undefined = service
  while (provider?.[NAMED_PROVIDER]) provider = provider[NAMED_PROVIDER]
  return provider && !missing.has(provider) ? (provider as object) : undefined
}

/**
 * What an addon is handed: providers without the app's definitions, taken from
 * the app when a calling addon has none for a service this one names.
 */
export const namedProvidersFor = (
  services: CoreSingletonServices,
  binders: NamedServiceBinders | null | undefined,
  app: Partial<CoreSingletonServices> | null | undefined
): CoreSingletonServices => {
  let result = services
  for (const name of names) {
    const current = (services as NamedProviders)[name]
    const provider = providerOf(
      current ?? (binders?.[name] ? (app as NamedProviders)?.[name] : undefined)
    )
    if (provider !== current) {
      result = { ...result }
      ;(result as NamedProviders)[name] = provider
    }
  }
  return result
}

// The definitions are the object, so enumerating it shows nothing else. The
// provider answers the rest with its own receiver, so private state and
// optional members work as they do when it is used directly.
const registry = (provider: object, definitions: Record<string, unknown>) =>
  new Proxy<Record<PropertyKey, unknown>>(
    Object.assign(Object.create(null), definitions),
    {
      get(own, property) {
        if (property === NAMED_PROVIDER) return provider
        if (Object.hasOwn(own, property)) return own[property]
        const value = Reflect.get(provider, property, provider)
        return typeof value === 'function' ? value.bind(provider) : value
      },
    }
  )

/**
 * Binds what the addon declares. `complete` is false when a service had no
 * provider, and such a result must not be kept.
 */
export const bindAddonNamedServices = async (
  services: CoreSingletonServices,
  host: CoreSingletonServices,
  binders: NamedServiceBinders
): Promise<{ bound: CoreSingletonServices; complete: boolean }> => {
  const bound = { ...services }
  const slots = bound as NamedProviders
  let complete = true
  for (const name of names) {
    const bind = binders[name]
    if (!bind) continue
    const found = providerOf(slots[name] ?? (host as NamedProviders)[name])
    complete &&= !!found
    const provider = found ?? missingProvider(NAMED_SERVICES[name])
    slots[name] = registry(provider, await bind(provider))
  }
  return { bound, complete }
}
