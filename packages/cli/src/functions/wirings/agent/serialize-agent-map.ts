import type { AgentsMeta } from '@pikku/core/agent'
import { serializeImportMap } from '../../../utils/serialize-import-map.js'
import type { TypesMap } from '@pikku/inspector'
import { serializeCustomTypesImport } from '../../../utils/custom-types-file.js'
import type { Logger } from '@pikku/core/services'

export const serializeAgentMap = (
  logger: Logger,
  relativeToPath: string,
  packageMappings: Record<string, string>,
  typesMap: TypesMap,
  agentsMeta: AgentsMeta,
  customTypesFile: string
) => {
  const requiredTypes = new Set<string>()

  const serializedAgents = generateAgents(agentsMeta, typesMap, requiredTypes)

  const hasAny = Object.keys(agentsMeta).length > 0

  const serializedImportMap = hasAny
    ? serializeImportMap(
        logger,
        relativeToPath,
        packageMappings,
        typesMap,
        requiredTypes
      )
    : ''

  const customTypesImport = hasAny
    ? serializeCustomTypesImport(
        relativeToPath,
        customTypesFile,
        packageMappings,
        typesMap
      )
    : ''

  return `/**
 * Agent type map with output types for each agent
 */

${serializedImportMap}
${customTypesImport}

interface AgentHandler<O> {
    output: O;
}

${serializedAgents}
`
}

function generateAgents(
  agentsMeta: AgentsMeta,
  typesMap: TypesMap,
  requiredTypes: Set<string>
) {
  const agentsObj: Record<string, { outputType: string }> = {}

  for (const [agentName, meta] of Object.entries(agentsMeta)) {
    let outputType = 'string'
    if (meta.outputSchema) {
      try {
        outputType = typesMap.getTypeMeta(meta.outputSchema).uniqueName
      } catch {
        outputType = meta.outputSchema
      }
      requiredTypes.add(outputType)
    }
    agentsObj[agentName] = { outputType }
  }

  let agentsStr =
    '/** Agent names in this package and the output type of each agent. */\nexport type AgentMap = {\n'
  for (const [agentName, handler] of Object.entries(agentsObj)) {
    agentsStr += `  readonly '${agentName}': AgentHandler<${handler.outputType}>,\n`
  }
  agentsStr += '};'

  return agentsStr
}
