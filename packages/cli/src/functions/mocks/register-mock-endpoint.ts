import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { addFunction } from '@pikku/core/function'
import { addHTTPMiddleware, httpRouter } from '@pikku/core/http'
import { getSchema } from '@pikku/core/schema'
import { pikkuState } from '@pikku/core/state'
import {
  answerMock,
  catalogOf,
  scenariosOf,
  type MockFunctionMeta,
  type MockProject,
} from './mock-endpoint.js'
import {
  createFrameStore,
  FRAME_NAME,
  FRAME_TTL_MS,
  parseSituation,
  type FrameStore,
} from './mock-frames.js'
import {
  exposedAddonFunction,
  exposedAddonRpcNames,
  type RemoteContract,
} from './addon-functions.js'
import {
  addonMockSources,
  findPackageDir,
  remoteContractReader,
} from './addon-mocks.js'
import { createSampleStore, type SampleStore } from './mock-samples.js'
import { readMocks } from './read.js'
import { rpcNameOfRoute } from './route-function.js'

export const MOCK_ROUTE = '/mock/:functionName'
export const FRAME_ROUTE = '/mock/frames/:frame'
const FRAME_HEADER = 'x-pikku-frame'
const FUNCTION_ID = 'pikkuMockAnswer'

const fileCache = new Map<
  string,
  { mtimeMs: number; size: number; value: unknown }
>()

/** Parsed JSON of `path`, read again only when its mtime or size changes, so a regeneration shows without a restart. */
const readJson = (path: string): unknown => {
  try {
    const stat = statSync(path)
    const hit = fileCache.get(path)
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size)
      return hit.value
    const value = JSON.parse(readFileSync(path, 'utf8'))
    fileCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, value })
    return value
  } catch {
    fileCache.delete(path)
    return undefined
  }
}

const own = <T>(record: Record<string, T> | undefined, key: string) =>
  record && Object.hasOwn(record, key) ? record[key] : undefined

const VERBOSE_META = ['function', 'pikku-functions-meta-verbose.gen.json']

/**
 * Reads the generated `.pikku` files (cached by mtime), so a regeneration shows without a restart. The `.mocks` files are read on each call.
 *
 * An addon function (`ns:fn`) takes its meta and its output schema from the
 * addon package's own `pikkuState` (loaded by its bootstrap, the same meta the
 * real `/rpc` route reads). That meta is the runtime one, with no `errors`,
 * `throws`, `title` or `description`, so those are added from the addon's
 * verbose meta when its package directory ships one (a workspace-linked addon
 * does; a published `dist` does not). `.mocks` shipped by the addon are read too.
 * A remote addon's function takes both from its contract (`remoteContractReader`).
 */
export const projectFromDisk = (
  rootDir: string,
  pikkuDir: string
): MockProject => {
  const from = [dirname(pikkuDir), rootDir]
  const remoteContract = remoteContractReader(rootDir, from, readJson)
  const addonVerbose = (pkg: string, name: string): MockFunctionMeta => {
    const dir = findPackageDir(pkg, from)
    if (!dir) return {}
    for (const base of [
      join(dir, '.pikku', 'addon'),
      join(dir, 'dist', '.pikku', 'addon'),
    ]) {
      const meta = readJson(join(base, ...VERBOSE_META)) as
        Record<string, MockFunctionMeta> | undefined
      const entry = own(meta, name)
      if (entry) return entry
    }
    return {}
  }
  return {
    functionMeta: (name) => {
      const local = own(
        readJson(join(pikkuDir, ...VERBOSE_META)) as
          Record<string, MockFunctionMeta> | undefined,
        name
      )
      if (local) return local
      const addon = exposedAddonFunction(name, remoteContract)
      if (!addon) return undefined
      if (addon.remote) return addon.meta
      const { errors, throws, title, description } = addonVerbose(
        addon.package,
        addon.name
      ) as MockFunctionMeta & { title?: string; description?: string }
      return {
        ...addon.meta,
        ...(errors && { errors }),
        ...(throws && { throws }),
        ...(title && { title }),
        ...(description && { description }),
      } as MockFunctionMeta
    },
    schema: (name, owner) => {
      const addon = owner
        ? exposedAddonFunction(owner, remoteContract)
        : undefined
      if (addon?.remote)
        return addon.meta.outputSchemaName === name
          ? addon.meta.outputSchema
          : undefined
      return addon
        ? getSchema(name, addon.package)
        : readJson(join(pikkuDir, 'schemas', 'schemas', `${name}.schema.json`))
    },
    mocks: async (name) =>
      (
        await readMocks(
          rootDir,
          addonMockSources(pikkuState(null, 'addons', 'packages'), from)
        )
      ).find((entry) => entry.rpc === name)?.mocks ?? [],
    remoteContract,
  }
}

/**
 * The function id behind `/rpc/<name>` when the real route would run it from
 * outside: an own key of the rpc meta (never `constructor` or `__proto__`), a
 * function that is `expose: true` and not a scenario step. Otherwise an addon
 * function `ns:fn` that the addon and the wiring both expose, answered by its
 * own name, a remote addon's included when its contract is on disk.
 */
const exposedFunction = (
  rpcName: string,
  remoteContract?: RemoteContract
): string | undefined => {
  const funcId = own(
    pikkuState(null, 'rpc', 'meta') as Record<string, string>,
    rpcName
  )
  if (funcId === undefined)
    return exposedAddonFunction(rpcName, remoteContract) ? rpcName : undefined
  const meta = own(
    pikkuState(null, 'function', 'meta') as Record<string, any>,
    funcId
  )
  return meta?.expose && !meta.scenarioStep ? funcId : undefined
}

const sleep = (ms: number) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : undefined

/**
 * Answers `POST /rpc/<name>`, or a JSON HTTP route wired to an exposed function, from the generator when the request names a frame
 * (`x-pikku-frame`) and either that frame's situation names the function or the
 * function is declared `mock: true`. It is HTTP group middleware for `*`, which
 * runs before the session is read and the function runs, and answers without
 * calling `next`. Lowest priority, so the project's own CORS middleware has
 * already set its headers.
 */
const frameMiddleware = (
  project: MockProject,
  store: FrameStore,
  samples: SampleStore
) => {
  const middleware = async (services: unknown, wire: any, next: any) => {
    const http = wire.http
    const frame = http?.request?.header(FRAME_HEADER)
    const framed = !!frame && FRAME_NAME.test(frame)
    if (!http?.request) return next()
    const method = http.request.method()
    const path = http.request.path()
    const viaRpc = /\/rpc\/[^/]+$/.test(path)
    // A call through the function's own HTTP route is answered like `/rpc/<name>`.
    const rpcName = viaRpc
      ? http.request.params().rpcName
      : rpcNameOfRoute(
          method,
          path,
          (name) => http.request.header(name),
          project.remoteContract
        )
    const funcId =
      typeof rpcName === 'string'
        ? exposedFunction(rpcName, project.remoteContract)
        : undefined
    if (typeof rpcName !== 'string' || funcId === undefined) return next()
    const real = () => {
      if (viaRpc && method !== 'post') return next()
      // Remember what the real function answers, to shape generated answers from it.
      const response = http.response
      const json = response?.json?.bind(response)
      if (json)
        response.json = (data: unknown) => {
          const status = response.statusCode
          if (status === undefined || (status >= 200 && status < 300))
            samples.remember(funcId, data)
          return json(data)
        }
      return next()
    }
    if (!framed) return real()
    store.see(frame, rpcName)
    if (viaRpc && method !== 'post') return next()
    const situation = store.get(frame, true)
    const scenario = own(situation?.scenarios, rpcName)
    if (
      scenario === undefined &&
      (project.functionMeta(funcId) as { mock?: boolean } | undefined)?.mock !==
        true
    )
      return real()
    let input: unknown
    try {
      // For a route this is the merge the function would get: params, query and body.
      const data = (await http.request.data()) as { data?: unknown } | undefined
      input = viaRpc ? data?.data : data
    } catch {
      return real()
    }
    const delay = own(situation?.delays, rpcName)
    const respond = async () => {
      const answer = await answerMock(
        {
          functionName: funcId,
          scenario: scenario ?? 'healthy',
          delay: delay === undefined ? undefined : String(delay),
          input,
          sample:
            situation?.samples === false ? undefined : samples.get(funcId),
        },
        project
      )
      await sleep(answer.delayMs)
      http.response.status(answer.status)
      http.response.json(answer.body)
    }
    // An addon's route runs the addon package's own `*` group, not the project's
    // (so not its CORS): run the project's group around the answer by hand.
    const rootGroup = (pikkuState(null, 'middleware', 'httpGroup')['*'] ??
      []) as any[]
    const outer = rootGroup.includes(middleware)
      ? []
      : rootGroup.filter((m) => m.__pikkuMockFrames !== true)
    const run = async (index: number): Promise<void> =>
      index < outer.length
        ? outer[index](services, wire, () => run(index + 1))
        : respond()
    await run(0)
  }
  ;(middleware as any).__priority = 'lowest'
  ;(middleware as any).__pikkuMockFrames = true
  return middleware
}

const installed = new WeakMap<MockProject, FrameStore>()

/** The real answers this dev process has seen, in memory only. */
const samples: SampleStore = createSampleStore()
/** Forgets every sample (tests). */
export const clearSamples = () => samples.clear()

/**
 * Serves `POST|GET /mock/<function>?scenario=&seed=&delay=`, lists them on `GET /mock`, keeps a situation
 * per frame (`PUT|GET|DELETE /mock/frames/<frame>`) and answers the frame's
 * `/rpc/<name>` calls from the generator. Called by `pikku dev` only, never by
 * `pikku serve` or a deployed bundle.
 */
export const registerMockEndpoint = (project: MockProject): void => {
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  if (process.env.NODE_ENV === 'production') return
  let frames = installed.get(project)
  if (!frames) {
    // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
    const ttl = Number(process.env.PIKKU_MOCK_FRAME_TTL_MS)
    frames = createFrameStore(ttl > 0 ? ttl : FRAME_TTL_MS)
    installed.set(project, frames)
  }
  const store = frames
  const groups = pikkuState(null, 'middleware', 'httpGroup')
  const known = ((groups['*'] ?? []) as unknown[]).some(
    (m) => (m as any).__pikkuMockFrames === true
  )
  if (!known)
    addHTTPMiddleware('*', [frameMiddleware(project, store, samples) as any])
  // A route wired by an addon runs that package's `*` group, so the middleware goes there too.
  for (const [, config] of pikkuState(null, 'addons', 'packages')) {
    const pkg = config as { package: string; remote?: boolean }
    if (pkg.remote) continue
    const group = pikkuState(pkg.package, 'middleware', 'httpGroup')
    if (
      !((group['*'] ?? []) as any[]).some((m) => m.__pikkuMockFrames === true)
    )
      addHTTPMiddleware(
        '*',
        [frameMiddleware(project, store, samples) as any],
        pkg.package
      )
  }

  const functions = pikkuState(null, 'function', 'meta') as Record<
    string,
    unknown
  >
  const httpMeta = pikkuState(null, 'http', 'meta') as Record<
    string,
    Record<string, unknown>
  >
  const routes = pikkuState(null, 'http', 'routes')
  const addRoute = (
    method: 'get' | 'post' | 'put' | 'delete',
    route: string,
    id: string,
    func: (
      services: unknown,
      data: Record<string, unknown>,
      wire: any
    ) => Promise<unknown>,
    params: string[],
    query: string[]
  ) => {
    addFunction(id, { func, auth: false } as any)
    functions[id] = {
      pikkuFuncId: id,
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
      tags: ['pikku'],
      title: 'Mock answer',
    }
    httpMeta[method] ??= {}
    httpMeta[method]![route] = {
      pikkuFuncId: id,
      route,
      method,
      auth: false,
      // What codegen writes for every route, so the project's own `addHTTPMiddleware('*')`
      // (CORS, say) wraps a mock answer like any other.
      middleware: [{ type: 'http', route: '*' }],
      requiresSession: false,
      params,
      query,
    }
    // Not wireHTTP: the inspector refuses that call inside a function, and this
    // route must exist only in a process that registers it.
    if (!routes.has(method)) routes.set(method, new Map())
    routes.get(method)!.set(route, {
      method,
      route,
      func: { func },
      auth: false,
    } as any)
  }

  const answer = async (
    _services: unknown,
    data: Record<string, unknown>,
    wire: any
  ) => {
    const { functionName, scenario, seed, delay, ...input } = data
    const result = await answerMock(
      {
        functionName: String(functionName),
        scenario: scenario === undefined ? undefined : String(scenario),
        seed: seed === undefined ? undefined : String(seed),
        delay: delay === undefined ? undefined : String(delay),
        input,
        sample: samples.get(String(functionName)),
      },
      project
    )
    await sleep(result.delayMs)
    wire.http?.response?.status(result.status)
    return result.body
  }
  for (const method of ['get', 'post'] as const)
    addRoute(
      method,
      MOCK_ROUTE,
      FUNCTION_ID,
      answer,
      ['functionName'],
      ['scenario', 'seed', 'delay']
    )

  addRoute(
    'get',
    '/mock',
    'pikkuMockCatalog',
    async () => {
      const rpcs: Record<string, string> = {}
      for (const name of [
        ...Object.keys(pikkuState(null, 'rpc', 'meta')),
        ...exposedAddonRpcNames(project.remoteContract),
      ]) {
        const funcId = exposedFunction(name, project.remoteContract)
        if (funcId !== undefined) rpcs[name] = funcId
      }
      return catalogOf(rpcs, project, (funcId) => samples.has(funcId))
    },
    [],
    []
  )

  const frameName = (data: Record<string, unknown>) =>
    FRAME_NAME.test(String(data.frame)) ? String(data.frame) : undefined
  const badFrame = (wire: any) => {
    wire.http?.response?.status(400)
    return { message: 'A frame name is 1 to 64 letters, digits, _ . : -' }
  }
  addRoute(
    'put',
    FRAME_ROUTE,
    'pikkuMockFramePut',
    async (_services, data, wire) => {
      const name = frameName(data)
      if (!name) return badFrame(wire)
      const parsed = parseSituation(data)
      if ('error' in parsed) {
        wire.http?.response?.status(400)
        return { message: parsed.error }
      }
      const problems: string[] = []
      const { scenarios, delays } = parsed.situation
      for (const fn of new Set([
        ...Object.keys(scenarios),
        ...Object.keys(delays ?? {}),
      ])) {
        const funcId = exposedFunction(fn, project.remoteContract)
        const meta =
          funcId === undefined ? undefined : project.functionMeta(funcId)
        if (funcId === undefined || !meta) {
          problems.push(`${fn} is not an exposed function`)
          continue
        }
        const scenario = own(scenarios, fn)
        if (scenario === undefined) continue
        const available = scenariosOf(meta, await project.mocks(funcId))
        if (!available.includes(scenario))
          problems.push(
            `${fn} has no scenario "${scenario}" (available: ${available.join(', ')})`
          )
      }
      if (problems.length) {
        wire.http?.response?.status(400)
        return { message: problems.join('; ') }
      }
      store.put(name, parsed.situation)
      wire.http?.response?.status(204).json(undefined as never)
    },
    ['frame'],
    []
  )
  addRoute(
    'delete',
    FRAME_ROUTE,
    'pikkuMockFrameDelete',
    async (_services, data, wire) => {
      const name = frameName(data)
      if (!name) return badFrame(wire)
      store.delete(name)
      wire.http?.response?.status(204).json(undefined as never)
    },
    ['frame'],
    []
  )
  addRoute(
    'get',
    FRAME_ROUTE,
    'pikkuMockFrameGet',
    async (_services, data, wire) => {
      const name = frameName(data)
      if (!name) return badFrame(wire)
      const situation = store.get(name, true)
      return {
        scenarios: {},
        delays: {},
        ...situation,
        seen: store.seen(name) ?? [],
      }
    },
    ['frame'],
    []
  )
  httpRouter.reset()
}
