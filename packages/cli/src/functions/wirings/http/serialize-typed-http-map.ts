import type { HTTPWiringsMeta } from '@pikku/core/http'
import { serializeImportMap } from '../../../utils/serialize-import-map.js'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'
import type { MetaInputTypes, TypesMap } from '@pikku/inspector'
import { serializeCustomTypesImport } from '../../../utils/custom-types-file.js'
import type { FunctionsMeta, Logger } from '@pikku/core/services'
import { isAddonSubscribe } from '../../../utils/addon-subscribe.js'

type WireAddonDeclarations = Map<string, { package: string }>

export const serializeTypedHTTPWiringsMap = (
  logger: Logger,
  relativeToPath: string,
  packageMappings: Record<string, string>,
  typesMap: TypesMap,
  wiringsMeta: HTTPWiringsMeta,
  metaTypes: MetaInputTypes,
  resolvedIOTypes: Record<string, { inputType: string; outputType: string }>,
  rpcInternalMapDeclarationFile: string,
  customTypesFile: string,
  wireAddonDeclarations?: WireAddonDeclarations,
  addonFunctions?: Record<string, FunctionsMeta>
) => {
  const requiredTypes = new Set<string>()
  const serializedMetaTypes = generateMetaTypes(
    metaTypes,
    typesMap,
    requiredTypes
  )
  const serializedHTTPWirings = generateHTTPWirings(
    wiringsMeta,
    resolvedIOTypes,
    requiredTypes,
    wireAddonDeclarations,
    addonFunctions
  )

  const needsFlattenedRPCMap = Array.from(requiredTypes).some((t) =>
    t.includes('FlattenedRPCMap')
  )
  if (needsFlattenedRPCMap) {
    for (const t of Array.from(requiredTypes)) {
      if (t.includes('FlattenedRPCMap')) {
        requiredTypes.delete(t)
      }
    }
  }

  const serializedImportMap = serializeImportMap(
    logger,
    relativeToPath,
    packageMappings,
    typesMap,
    requiredTypes
  )

  const rpcMapImport = needsFlattenedRPCMap
    ? `import type { FlattenedRPCMap } from '${getFileImportRelativePath(relativeToPath, rpcInternalMapDeclarationFile, packageMappings)}'`
    : ''

  const customTypesImport = serializeCustomTypesImport(
    relativeToPath,
    customTypesFile,
    packageMappings,
    typesMap
  )

  return `/**
 * This provides the structure needed for typescript to be aware of routes and their return types
 */

${serializedImportMap}
${rpcMapImport}
${customTypesImport}
${serializedMetaTypes}

interface HTTPWiringHandler<I, O> {
    input: I;
    output: O;
}

${serializedHTTPWirings}

export type HTTPWiringHandlerOf<HTTPWiring extends keyof HTTPWiringsMap, Method extends keyof HTTPWiringsMap[HTTPWiring]> =
    HTTPWiringsMap[HTTPWiring][Method] extends { input: infer I; output: infer O }
        ? HTTPWiringHandler<I, O>
        : never;

export type HTTPWiringsWithMethod<Method extends string> = {
  [HTTPWiring in keyof HTTPWiringsMap]: Method extends keyof HTTPWiringsMap[HTTPWiring] ? HTTPWiring : never;
}[keyof HTTPWiringsMap];
  `
}

function generateHTTPWirings(
  routesMeta: HTTPWiringsMeta,
  resolvedIOTypes: Record<string, { inputType: string; outputType: string }>,
  requiredTypes: Set<string>,
  wireAddonDeclarations?: WireAddonDeclarations,
  addonFunctions?: Record<string, FunctionsMeta>
) {
  const routesObj: Record<
    string,
    Record<string, { inputType: string; outputType: string }>
  > = {}

  for (const methods of Object.values(routesMeta)) {
    for (const meta of Object.values(methods)) {
      const { route, method, pikkuFuncId } = meta

      if (!routesObj[route]) {
        routesObj[route] = {}
      }

      const resolved = resolvedIOTypes[pikkuFuncId]
      if (!resolved) {
        if (isAddonSubscribe(addonFunctions, pikkuFuncId)) {
          // The addon publishes no type for it, and the topic it answers with
          // never reaches the client.
          routesObj[route][method] = {
            inputType: 'unknown',
            outputType: 'string',
          }
          continue
        }
        const namespace = pikkuFuncId.slice(0, pikkuFuncId.indexOf(':'))
        if (namespace && wireAddonDeclarations?.has(namespace)) {
          // Addon functions aren't in the consumer's local resolvedIOTypes, but
          // their real types are reachable through the generated FlattenedRPCMap
          // (the addon's RPC map is merged in under its namespace). Adding these
          // to requiredTypes triggers the FlattenedRPCMap import below.
          const inputType = `FlattenedRPCMap['${pikkuFuncId}']['input']`
          const outputType = `FlattenedRPCMap['${pikkuFuncId}']['output']`
          requiredTypes.add(inputType)
          requiredTypes.add(outputType)
          routesObj[route][method] = { inputType, outputType }
          continue
        }
        throw new Error(
          `Function ${pikkuFuncId} not found in resolvedIOTypes. Please check your configuration.`
        )
      }

      requiredTypes.add(resolved.inputType)
      requiredTypes.add(resolved.outputType)

      routesObj[route][method] = resolved
    }
  }

  // Build the routes object as a string
  let routesStr = 'export type HTTPWiringsMap = {\n'

  for (const [routePath, methods] of Object.entries(routesObj)) {
    routesStr += `  readonly '${routePath}': {\n`
    for (const [method, handler] of Object.entries(methods)) {
      routesStr += `    readonly ${method.toUpperCase()}: HTTPWiringHandler<${handler.inputType}, ${handler.outputType}>,\n`
    }
    routesStr += '  },\n'
  }

  routesStr += '};'

  return routesStr
}

const generateMetaTypes = (
  metaTypes: MetaInputTypes,
  typesMap: TypesMap,
  requiredTypes: Set<string>
) => {
  const nameToTypeMap = Array.from(metaTypes.entries()).reduce<
    Map<string, string>
  >((result, [_name, { query, body, params }]) => {
    let uniqueName: string
    try {
      uniqueName = typesMap.getTypeMeta(_name).uniqueName
    } catch {
      // Zod-derived schema - use the name directly
      uniqueName = _name
    }
    requiredTypes.add(uniqueName)
    const queryType =
      query && query.length > 0
        ? `Pick<${uniqueName}, '${query?.join("' | '")}'>`
        : undefined
    if (queryType) {
      result.set(`${uniqueName}Query`, queryType)
    }
    const paramsType =
      params && params.length > 0
        ? `Pick<${uniqueName}, '${params.join("' | '")}'>`
        : undefined
    if (paramsType) {
      result.set(`${uniqueName}Params`, paramsType)
    }
    const bodyType =
      (body && body.length > 0) || (params && params.length > 0)
        ? `Omit<${uniqueName}, '${[...new Set([...(query || []), ...(params || [])])].join("' | '")}'>`
        : uniqueName!
    if (bodyType) {
      result.set(`${uniqueName}Body`, bodyType)
    }
    return result
  }, new Map())

  return `
// The '& {}' is a workaround for not directly refering to a type since it confuses typescript
${Array.from(nameToTypeMap.entries())
  .map(([name, type]) => `export type ${name} = ${type} & {}`)
  .join('\n')}`
}
