import { pikkuSessionlessFunc } from '#pikku/function'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'
import { writeWiringMeta } from '../../../utils/write-wiring-meta.js'
import { serializeAgentMap } from './serialize-agent-map.js'
import { writeCustomTypesFile } from '../../../utils/custom-types-file.js'
import { serializeModelAliases } from './serialize-model-aliases.js'

export const pikkuAgent = pikkuSessionlessFunc<
  void,
  { hasMeta: boolean; hasAgents: boolean }
>({
  func: async ({ logger, config, getInspectorState }) => {
    const { agents, functions } = await getInspectorState()
    const {
      agentWiringsFile,
      agentWiringMetaFile,
      agentWiringMetaJsonFile,
      agentMapDeclarationFile,
      modelAliasesFile,
      packageMappings,
      schema,
      addonName,
      models,
    } = config

    const agentFiles = agents.files as Map<
      string,
      { path: string; exportedName: string }
    >

    // Written even with no agents: the image/speech/embedding runner methods
    // take a model too.
    await writeFileInDir(
      logger,
      modelAliasesFile,
      serializeModelAliases(
        models,
        addonName ?? null,
        Object.keys(agents.models ?? {})
      )
    )

    const hasAgents =
      agentFiles.size > 0 && Object.keys(agents.agentsMeta).length > 0
    const hasMeta = hasAgents || Object.keys(agents.models ?? {}).length > 0
    if (hasMeta) {
      const packageArg = addonName ? `'${addonName}'` : 'null'
      const registerModels = agents.models
        ? `pikkuState(${packageArg}, 'agent', 'modelDefinitions', metaData.models as Record<string, ModelDefinition>)`
        : ''
      await writeWiringMeta({
        logger,
        meta: { agentsMeta: agents.agentsMeta, models: agents.models },
        metaJsonFile: agentWiringMetaJsonFile,
        metaFile: agentWiringMetaFile,
        packageMappings,
        supportsImportAttributes: schema?.supportsImportAttributes ?? false,
        serializeMetaTS: ({ importStatement }) =>
          `import { pikkuState } from '@pikku/core/state'
import type { AgentsMeta${agents.models ? ', ModelDefinition' : ''} } from '@pikku/core/agent'
${importStatement}
pikkuState(${packageArg}, 'agent', 'agentsMeta', metaData.agentsMeta as AgentsMeta)
${registerModels}`,
      })
    }

    if (!hasAgents) {
      // Still need to generate an empty agent map for the types import
      await writeFileInDir(
        logger,
        agentMapDeclarationFile,
        `/** This package declares no agents. */\nexport type AgentMap = {}\n`
      )
      return { hasMeta, hasAgents }
    }

    const lines: string[] = []

    lines.push(`import { addAgent } from '@pikku/core/agent'`)

    const metaImportPath = getFileImportRelativePath(
      agentWiringsFile,
      agentWiringMetaFile,
      packageMappings
    )
    lines.push(`import '${metaImportPath}'`)

    const sortedAgents = Array.from(agentFiles.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    )
    for (const [, { path, exportedName }] of sortedAgents) {
      const importPath = getFileImportRelativePath(
        agentWiringsFile,
        path,
        packageMappings
      )
      lines.push(`import { ${exportedName} } from '${importPath}'`)
    }

    lines.push('')

    const packageArg = addonName ? `, '${addonName}'` : ''
    for (const [agentName, { exportedName }] of sortedAgents) {
      lines.push(`addAgent('${agentName}', ${exportedName}${packageArg})`)
    }

    await writeFileInDir(logger, agentWiringsFile, lines.join('\n'))

    await writeCustomTypesFile(
      logger,
      config.customTypesDeclarationFile,
      packageMappings,
      functions.typesMap
    )
    await writeFileInDir(
      logger,
      agentMapDeclarationFile,
      serializeAgentMap(
        logger,
        agentMapDeclarationFile,
        packageMappings,
        functions.typesMap,
        agents.agentsMeta,
        config.customTypesDeclarationFile
      )
    )

    return { hasMeta, hasAgents }
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Finding AI agents',
      commandEnd: 'Found AI agents',
    }),
  ],
})
