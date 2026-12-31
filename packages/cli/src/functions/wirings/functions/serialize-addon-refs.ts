import type { FunctionsMeta } from '@pikku/core/services'
import { isAddonSubscribe } from '../../../utils/addon-subscribe.js'

interface AddonContracts {
  addonHttp: Record<string, Record<string, any>>
  addonChannel: Record<string, Record<string, any>>
  addonCli: Record<string, Record<string, any>>
  /** Each addon's function meta, by namespace: says which functions are subscribed to rather than called. */
  addonFunctions?: Record<string, FunctionsMeta>
}

type RefFunc = (pikkuFuncId: string) => string

const refFuncOf =
  (addonFunctions: AddonContracts['addonFunctions']): RefFunc =>
  (pikkuFuncId) => {
    const helper = isAddonSubscribe(addonFunctions, pikkuFuncId)
      ? '__refSubscribe'
      : 'ref'
    return `${helper}(${JSON.stringify(pikkuFuncId)})`
  }

/** The maps are `as const`, which would make a list readonly; the wirings take a plain one. */
const serializeField = (value: unknown): string =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? `${JSON.stringify(value)} as string[]`
    : JSON.stringify(value)

const isHttpRouteConfig = (value: any): boolean =>
  value &&
  typeof value === 'object' &&
  'method' in value &&
  'route' in value &&
  'func' in value

const isHttpRouteGroup = (value: any): boolean =>
  value &&
  typeof value === 'object' &&
  'routes' in value &&
  !('method' in value)

const serializeHttpRouteMap = (
  routes: Record<string, any>,
  refFunc: RefFunc
): string => {
  const entries = Object.entries(routes).map(([key, value]) => {
    if (isHttpRouteConfig(value)) {
      const parts: string[] = []
      for (const [field, fieldValue] of Object.entries(value)) {
        if (field === 'func') {
          parts.push(`func: ${refFunc((fieldValue as any).pikkuFuncId)}`)
          continue
        }
        if (fieldValue === null || fieldValue === undefined) continue
        parts.push(`${JSON.stringify(field)}: ${serializeField(fieldValue)}`)
      }
      return `${JSON.stringify(key)}: { ${parts.join(', ')} }`
    }

    if (isHttpRouteGroup(value)) {
      const parts: string[] = []
      if (value.basePath) {
        parts.push(`basePath: ${JSON.stringify(value.basePath)}`)
      }
      if (Array.isArray(value.tags) && value.tags.length > 0) {
        parts.push(`tags: ${serializeField(value.tags)}`)
      }
      if (value.auth !== undefined && value.auth !== null) {
        parts.push(`auth: ${JSON.stringify(value.auth)}`)
      }
      parts.push(`routes: ${serializeHttpRouteMap(value.routes, refFunc)}`)
      return `${JSON.stringify(key)}: { ${parts.join(', ')} }`
    }

    return `${JSON.stringify(key)}: ${serializeHttpRouteMap(value, refFunc)}`
  })
  return `{ ${entries.join(', ')} }`
}

const serializeHttpContract = (contract: any, refFunc: RefFunc): string => {
  const parts: string[] = []
  if (contract.basePath) {
    parts.push(`basePath: ${JSON.stringify(contract.basePath)}`)
  }
  if (Array.isArray(contract.tags) && contract.tags.length > 0) {
    parts.push(`tags: ${serializeField(contract.tags)}`)
  }
  if (contract.auth !== undefined && contract.auth !== null) {
    parts.push(`auth: ${JSON.stringify(contract.auth)}`)
  }
  parts.push(`routes: ${serializeHttpRouteMap(contract.routes ?? {}, refFunc)}`)
  return `{ ${parts.join(', ')} }`
}

const serializeChannelContract = (
  contract: Record<string, any>,
  refFunc: RefFunc
): string => {
  const entries = Object.entries(contract).map(
    ([action, value]) =>
      `${JSON.stringify(action)}: { func: ${refFunc(value.pikkuFuncId)} }`
  )
  return `{ ${entries.join(', ')} }`
}

const collectRendererPackages = (
  commands: Record<string, any>,
  into: Set<string>
): void => {
  for (const command of Object.values(commands)) {
    if (command.renderName && command.packageName) {
      into.add(command.packageName)
    }
    if (command.subcommands) {
      collectRendererPackages(command.subcommands, into)
    }
  }
}

const rendererAlias = (packageName: string): string =>
  `__renderers_${packageName.replace(/[^a-zA-Z0-9]/g, '_')}`

const serializeCliCommand = (value: any, refFunc: RefFunc): string => {
  const parts: string[] = []
  if (value.pikkuFuncId) {
    parts.push(`func: ${refFunc(value.pikkuFuncId)}`)
  }
  if (value.description) {
    parts.push(`description: ${JSON.stringify(value.description)}`)
  }
  if (value.parameters) {
    parts.push(`parameters: ${JSON.stringify(value.parameters)} as any`)
  }
  if (Array.isArray(value.positionals) && value.positionals.length > 0) {
    parts.push(`positionals: ${JSON.stringify(value.positionals)}`)
  }
  parts.push(`options: ${JSON.stringify(value.options ?? {})}`)
  if (value.renderName && value.packageName) {
    parts.push(
      `render: ${rendererAlias(value.packageName)}[${JSON.stringify(value.renderName)}]`
    )
  }
  if (value.subcommands) {
    parts.push(
      `subcommands: ${serializeCliCommands(value.subcommands, refFunc)}`
    )
  }
  return `{ ${parts.join(', ')} }`
}

const serializeCliCommands = (
  commands: Record<string, any>,
  refFunc: RefFunc
): string => {
  const entries = Object.entries(commands).map(
    ([command, value]) =>
      `${JSON.stringify(command)}: ${serializeCliCommand(value, refFunc)}`
  )
  return `{ ${entries.join(', ')} }`
}

const serializeRendererImports = (
  namespaces: Record<string, Record<string, any>>
): string => {
  const packages = new Set<string>()
  for (const contracts of Object.values(namespaces)) {
    for (const contract of Object.values(contracts)) {
      collectRendererPackages(contract, packages)
    }
  }
  return [...packages]
    .map(
      (packageName) =>
        `import * as ${rendererAlias(packageName)} from '${packageName}/renderers'`
    )
    .join('\n')
}

const serializeMap = (
  namespaces: Record<string, Record<string, any>>,
  serializeContract: (contract: any, refFunc: RefFunc) => string,
  refFunc: RefFunc
): string => {
  const entries: string[] = []
  for (const [namespace, contracts] of Object.entries(namespaces)) {
    for (const [contractName, contract] of Object.entries(contracts)) {
      const key = `${namespace}:${contractName}`
      entries.push(
        `  ${JSON.stringify(key)}: ${serializeContract(contract, refFunc)},`
      )
    }
  }
  return entries.length > 0 ? `{\n${entries.join('\n')}\n}` : '{}'
}

/** `ref()` for a function that answers with a topic: same proxy, not limited to what the RPC map lists. */
const SUBSCRIBE_HELPER = `const __refSubscribe = (name: string): PikkuFunctionConfig<any, string, 'session' | 'rpc'> => ({
  func: async (_services: any, data: any, { rpc }: any) => rpc.invoke(name, data),
})
`

/**
 * Emit the addon contract reference helpers (refHTTP / refChannel / refCLI)
 * mirroring `ref`. Each helper indexes a generated const map whose functions
 * are pre-bound to ref('namespace:fn') RPC proxies, so type-checking and
 * runtime wiring resolve from the same artifact. basePath can be overridden
 * per HTTP reference; otherwise the addon contract's own basePath is preserved.
 */
export const serializeAddonRefs = (state: AddonContracts): string => {
  const exported: AddonContracts = state ?? {
    addonHttp: {},
    addonChannel: {},
    addonCli: {},
  }
  const refFunc = refFuncOf(exported.addonFunctions)
  const httpMap = serializeMap(
    exported.addonHttp ?? {},
    serializeHttpContract,
    refFunc
  )
  const channelMap = serializeMap(
    exported.addonChannel ?? {},
    serializeChannelContract,
    refFunc
  )
  const cliMap = serializeMap(
    exported.addonCli ?? {},
    serializeCliCommands,
    refFunc
  )

  const rendererImports = serializeRendererImports(exported.addonCli ?? {})
  const subscribeHelper = [httpMap, channelMap].some((map) =>
    map.includes('__refSubscribe(')
  )
    ? SUBSCRIBE_HELPER
    : ''

  return `
${rendererImports}
/**
 * Addon contract references. Generated from each wired addon's published
 * contract metadata — no addon source is imported. Functions are proxied via
 * ref() (RPC) exactly like ref('namespace:fn').
 */
${subscribeHelper}const __addonHttp = ${httpMap} as const
const __addonChannel = ${channelMap} as const
const __addonCli = ${cliMap} as const

/**
 * Names an HTTP route an installed addon wires, so you can link or redirect to
 * it without hardcoding a path the addon may move.
 *
 * @example snippet: refHTTP
 */
export const refHTTP = <Name extends keyof typeof __addonHttp>(
  name: Name,
  options?: { basePath?: string }
): (typeof __addonHttp)[Name] => {
  const contract = __addonHttp[name] as any
  return (
    options?.basePath !== undefined
      ? { ...contract, basePath: options.basePath }
      : contract
  ) as (typeof __addonHttp)[Name]
}

/**
 * Names a channel an installed addon wires, for connecting to it without
 * hardcoding its name.
 *
 * @example snippet: refChannel
 */
export const refChannel = <Name extends keyof typeof __addonChannel>(
  name: Name
): (typeof __addonChannel)[Name] => __addonChannel[name]

/**
 * Names a CLI command an installed addon wires, for invoking it without
 * hardcoding its name.
 *
 * @example snippet: refCLI
 */
export const refCLI = <Name extends keyof typeof __addonCli>(
  name: Name
): (typeof __addonCli)[Name] => __addonCli[name]
`
}
