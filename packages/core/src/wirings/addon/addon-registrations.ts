import { pikkuState } from '../../pikku-state.js'
import type { CoreSingletonServices } from '../../types/core.types.js'

type Choices = Record<string, readonly string[]>
type Services = Promise<CoreSingletonServices>

// Two first calls must see the same populated service. Scope pending work
// to this wiring, and allow another attempt after a failed factory or bind.
const pending = new WeakMap<Choices, Map<string, Services>>()

export const withRegistrationLock = (
  choices: Choices,
  namespace: string,
  create: () => Services
): Services => {
  const running = pending.get(choices) ?? new Map<string, Services>()
  const existing = running.get(namespace)
  if (existing) return existing
  const result = Promise.resolve()
    .then(create)
    .finally(() => running.delete(namespace))
  running.set(namespace, result)
  pending.set(choices, running)
  return result
}

export const bindRegistrations = async (
  owner: string,
  choices: Choices,
  services: CoreSingletonServices
) => {
  const targets = pikkuState(owner, 'package', 'primitives')?.targets
  const addons = pikkuState(null, 'addons', 'packages')
  const seen = new Set<string>()
  const bindings: (() => Promise<void>)[] = []
  for (const [factory, namespaces] of Object.entries(choices)) {
    if (!targets || !Object.hasOwn(targets, factory))
      throw new Error(`Unknown primitive ${owner}.${factory}`)
    const { module, service } = targets[factory]
    const destination =
      Object.hasOwn(services, service) && Reflect.get(services, service)
    if (!destination || typeof destination.register !== 'function')
      throw new Error(`Missing registration service ${owner}.${service}`)
    for (const namespace of namespaces) {
      const provider = addons.get(namespace)
      if (!provider || provider.remote)
        throw new Error(`Expected local addon '${namespace}' for ${factory}`)
      const entries = pikkuState(
        provider.package,
        'package',
        'primitives'
      )?.registrations.filter(
        (r) => r.module === module && r.export === factory
      )
      if (!entries?.length)
        throw new Error(`Addon '${namespace}' declares no ${module}.${factory}`)
      for (const entry of entries) {
        const key = service + ':' + entry.name
        if (seen.has(key)) throw new Error('Duplicate registration ' + key)
        seen.add(key)
        bindings.push(async () => {
          const value = await entry.load()
          if (value.name !== entry.name)
            throw new Error('Stale primitive registration ' + key)
          await destination.register(value)
        })
      }
    }
  }
  for (const bind of bindings) await bind()
}
