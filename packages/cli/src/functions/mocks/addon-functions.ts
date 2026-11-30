import { pikkuState } from '@pikku/core/state'
import type { MockFunctionMeta } from './mock-endpoint.js'

export interface AddonFunction {
  namespace: string
  package: string
  /** The function's own name inside the addon. */
  name: string
  /** The addon package's runtime function meta: no `errors`, `throws`, `title` or `description`. */
  meta: MockFunctionMeta & { mock?: boolean; scenarioStep?: boolean }
}

/**
 * The rule of core's `isAddonFunctionExposed`, which the public `@pikku/core/addon`
 * entry does not export (the CLI must run against a core that predates one that does):
 * the addon must declare `expose: true`, then the wiring's `expose` is `true` or lists the name.
 */
const isExposed = (
  expose: boolean | string[] | undefined,
  name: string,
  declared: boolean | undefined
): boolean =>
  declared === true &&
  (Array.isArray(expose) ? expose.includes(name) : expose === true)

const own = <T>(record: Record<string, T> | undefined, key: string) =>
  record && Object.hasOwn(record, key) ? record[key] : undefined

/**
 * The addon function behind `/rpc/<namespace>:<function>`, when the real route
 * would run it from outside: the namespace is wired in this project, in
 * process (a remote addon has no meta here), the function is an own key of the
 * addon package's function meta (loaded into `pikkuState` by its bootstrap) and
 * both the addon's `expose: true` and the wiring's `expose` allow it, the rule
 * `rpcExposed` applies. Not a scenario step.
 */
export const exposedAddonFunction = (
  rpcName: string
): AddonFunction | undefined => {
  const colon = rpcName.indexOf(':')
  if (colon < 1) return undefined
  const namespace = rpcName.slice(0, colon)
  const name = rpcName.slice(colon + 1)
  const config = own(
    Object.fromEntries(pikkuState(null, 'addons', 'packages')),
    namespace
  ) as
    | { package: string; remote?: boolean; expose?: boolean | string[] }
    | undefined
  if (!config || config.remote) return undefined
  const meta = own(
    pikkuState(config.package, 'function', 'meta') as Record<string, any>,
    name
  )
  if (!meta || meta.scenarioStep) return undefined
  if (!isExposed(config.expose, name, meta.expose)) return undefined
  return { namespace, package: config.package, name, meta }
}

/** Every `namespace:function` this project may mock, in no particular order. */
export const exposedAddonRpcNames = (): string[] => {
  const names: string[] = []
  for (const [namespace, config] of pikkuState(null, 'addons', 'packages')) {
    if ((config as { remote?: boolean }).remote) continue
    for (const name of Object.keys(
      pikkuState(config.package, 'function', 'meta') ?? {}
    )) {
      const rpcName = `${namespace}:${name}`
      if (exposedAddonFunction(rpcName)) names.push(rpcName)
    }
  }
  return names
}
