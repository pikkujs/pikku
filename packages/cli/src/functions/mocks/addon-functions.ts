import { pikkuState } from '@pikku/core/state'
import type { MockFunctionMeta } from './mock-endpoint.js'

export interface AddonFunction {
  namespace: string
  package: string
  /** The function's own name inside the addon. */
  name: string
  /**
   * The addon package's runtime function meta: no `errors`, `throws`, `title` or `description`.
   * For a remote addon, the entry of its contract (SDK), which carries `outputSchema` inline.
   */
  meta: MockFunctionMeta & {
    mock?: boolean
    scenarioStep?: boolean
    outputSchema?: unknown
  }
  /** Wired with `wireRemoteAddon`: a real call is forwarded to the addon's host. */
  remote?: boolean
}

/**
 * The function meta of a remote addon's contract, by function name, read from
 * the SDK the project builds against; `undefined` when there is none on disk.
 */
export type RemoteContract = (
  pkg: string
) => Record<string, Record<string, unknown>> | undefined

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

/** `fn@v2` → `fn`: the wiring's `expose` names base functions. */
const baseName = (name: string) => name.replace(/@v\d+$/, '')

/**
 * The addon function behind `/rpc/<namespace>:<function>`, when the real route
 * would run it from outside: the namespace is wired in this project, the
 * function is an own key of the addon package's function meta (loaded into
 * `pikkuState` by its bootstrap) and both the addon's `expose: true` and the
 * wiring's `expose` allow it, the rule `rpcExposed` applies. Not a scenario step.
 *
 * A remote addon has no meta on this host, so its function is looked up in its
 * contract instead: an own key marked `remote: true`, which stands in for the
 * addon's `expose`, and the wiring's `expose` must name its base name, as core's
 * `rpcExposed` does before forwarding.
 */
export const exposedAddonFunction = (
  rpcName: string,
  remoteContract?: RemoteContract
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
  if (!config) return undefined
  if (config.remote) {
    const meta = own(remoteContract?.(config.package), name) as
      (AddonFunction['meta'] & { remote?: boolean }) | undefined
    if (!meta || meta.remote !== true || meta.scenarioStep) return undefined
    if (!isExposed(config.expose, baseName(name), true)) return undefined
    return { namespace, package: config.package, name, meta, remote: true }
  }
  const meta = own(
    pikkuState(config.package, 'function', 'meta') as Record<string, any>,
    name
  )
  if (!meta || meta.scenarioStep) return undefined
  if (!isExposed(config.expose, name, meta.expose)) return undefined
  return { namespace, package: config.package, name, meta }
}

/** Every `namespace:function` this project may mock, in no particular order. */
export const exposedAddonRpcNames = (
  remoteContract?: RemoteContract
): string[] => {
  const names: string[] = []
  for (const [namespace, config] of pikkuState(null, 'addons', 'packages')) {
    const functions = (config as { remote?: boolean }).remote
      ? remoteContract?.(config.package)
      : pikkuState(config.package, 'function', 'meta')
    for (const name of Object.keys(functions ?? {})) {
      const rpcName = `${namespace}:${name}`
      if (exposedAddonFunction(rpcName, remoteContract)) names.push(rpcName)
    }
  }
  return names
}
