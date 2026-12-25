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

const providerOf = (service: any) => {
  while (service?.[NAMED_PROVIDER]) service = service[NAMED_PROVIDER]
  return service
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
  const result: any = { ...services }
  for (const name of names) {
    const provider = providerOf(
      result[name] ?? (binders?.[name] ? app?.[name] : undefined)
    )
    if (provider) result[name] = provider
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
  const result: any = { ...services }
  for (const name of names) {
    const bind = binders[name]
    if (!bind) continue
    const provider = providerOf(result[name] ?? (host as any)[name])
    if (!provider) throw new Error(NAMED_SERVICES[name])
    result[name] = registry(provider, await bind(provider))
  }
  return result
}
