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

const providerOf = (service: object | undefined) => {
  let provider: { [NAMED_PROVIDER]?: object } | undefined = service
  while (provider?.[NAMED_PROVIDER]) provider = provider[NAMED_PROVIDER]
  return provider as object | undefined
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
  const result = { ...services }
  const slots = result as NamedProviders
  for (const name of names) {
    const provider = providerOf(
      slots[name] ??
        (binders?.[name] ? (app as NamedProviders)?.[name] : undefined)
    )
    if (provider) slots[name] = provider
  }
  return result
}

// The provider keeps its own receiver, so private state and optional members
// work as they do when it is used directly.
const registry = (provider: object, definitions: Record<string, unknown>) =>
  new Proxy(provider, {
    get(target, property) {
      if (property === NAMED_PROVIDER) return target
      if (Object.hasOwn(definitions, property)) {
        return definitions[property as string]
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })

export const bindAddonNamedServices = async (
  services: CoreSingletonServices,
  host: CoreSingletonServices,
  binders: NamedServiceBinders
): Promise<CoreSingletonServices> => {
  const result = { ...services }
  const slots = result as NamedProviders
  for (const name of names) {
    const bind = binders[name]
    if (!bind) continue
    const provider = providerOf(slots[name] ?? (host as NamedProviders)[name])
    if (!provider) throw new Error(NAMED_SERVICES[name])
    slots[name] = registry(provider, await bind(provider))
  }
  return result
}
