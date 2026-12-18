import { httpRouter } from '@pikku/core/http'
import { pikkuState } from '@pikku/core/state'
import { exposedAddonFunction, type RemoteContract } from './addon-functions.js'

const own = <T>(record: Record<string, T> | undefined, key: string) =>
  record && Object.hasOwn(record, key) ? record[key] : undefined

/**
 * The rpc name of the function an HTTP request would run, resolved with the
 * router the real runner uses (so `:params` and the route's own prefix match
 * alike), or `undefined` when the request is not a plain JSON function route:
 * no match, a channel, a stream (`sse`), `returnsJSON: false`, an `xml` body, a websocket
 * upgrade or an event-stream request, or a function with no rpc name. The
 * caller still applies the exposure rule to the name.
 *
 * The name is the one `/rpc/<name>` uses: the key of the rpc meta that maps to
 * the route's function (the function id itself when it is a key), or
 * `namespace:function` when the route belongs to an addon package.
 */
export const rpcNameOfRoute = (
  method: string,
  path: string,
  header: (name: string) => string | null | undefined,
  remoteContract?: RemoteContract
): string | undefined => {
  if (header('upgrade') || /text\/event-stream/i.test(header('accept') ?? ''))
    return undefined
  const matched = httpRouter.match(method as any, path)
  if (!matched) return undefined
  const route = pikkuState(null, 'http', 'routes')
    .get(method as any)
    ?.get(matched.route)
  if (
    !route ||
    route.sse ||
    route.returnsJSON === false ||
    route.contentType === 'xml'
  )
    return undefined
  const meta = own(
    pikkuState(null, 'http', 'meta')[method as 'get'] as Record<string, any>,
    matched.route
  )
  if (!meta || meta.sse || typeof meta.pikkuFuncId !== 'string')
    return undefined
  const funcId: string = meta.pikkuFuncId
  if (meta.packageName) {
    for (const [namespace, config] of pikkuState(null, 'addons', 'packages'))
      if (config.package === meta.packageName) return `${namespace}:${funcId}`
    return undefined
  }
  // A project route that references an addon function (`ref('studio:account')`)
  // carries the namespaced id and no `packageName`; that id is the rpc name.
  if (exposedAddonFunction(funcId, remoteContract)) return funcId
  const rpcs = pikkuState(null, 'rpc', 'meta') as Record<string, string>
  if (own(rpcs, funcId) === funcId) return funcId
  return Object.keys(rpcs).find((name) => own(rpcs, name) === funcId)
}
