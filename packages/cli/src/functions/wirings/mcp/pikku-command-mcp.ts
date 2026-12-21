import { pikkuSessionlessFunc } from '#pikku/function'
import { assignMcpWireNames } from '@pikku/core/mcp'
import type { MCPWireNames } from '@pikku/core/mcp'
import { serializeFileImports } from '../../../utils/file-imports-serializer.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { readFile } from 'fs/promises'
import { join } from 'path'
import {
  removeEmptyWiring,
  writeWiringMeta,
} from '../../../utils/write-wiring-meta.js'

/**
 * Records each target's wire name on its meta entry, and returns the renamed
 * ones as a wire name -> registered name index.
 *
 * See `mcp-wire-names-are-assigned-over-the-whole-registry.md`.
 */
const withWireNames = <Entry extends object>(
  meta: Record<string, Entry>
): {
  meta: Record<string, Entry & { wireName: string }>
  renamed: Record<string, string>
} => {
  const assigned = assignMcpWireNames(Object.keys(meta))
  const renamed: Record<string, string> = {}
  const annotated: Record<string, Entry & { wireName: string }> = {}
  for (const [name, entry] of Object.entries(meta)) {
    const wireName = assigned.get(name)!
    annotated[name] = { ...entry, wireName }
    if (wireName !== name) {
      renamed[wireName] = name
    }
  }
  return { meta: annotated, renamed }
}

// Helper function to generate arguments from schema
const generateArgumentsFromSchema = async (
  inputSchema: string | null,
  schemaDirectory: string,
  typesMap: any,
  logger: any
): Promise<Array<{ name: string; description: string; required: boolean }>> => {
  if (!inputSchema) return []

  if (
    [
      'boolean',
      'string',
      'number',
      'null',
      'undefined',
      'void',
      'unknown',
      'never',
    ].includes(inputSchema)
  ) {
    return []
  }

  const uniqueName = typesMap.getUniqueName(inputSchema)
  if (!uniqueName) return []

  const schemaPath = join(
    schemaDirectory,
    'schemas',
    `${uniqueName}.schema.json`
  )

  try {
    const schemaContent = await readFile(schemaPath, 'utf-8')
    const schema = JSON.parse(schemaContent)

    const argumentsArray: Array<{
      name: string
      description: string
      required: boolean
    }> = []
    if (schema && typeof schema === 'object' && schema.properties) {
      const properties = schema.properties as Record<string, any>
      const required = (schema.required as string[]) || []

      for (const [propName, propSchema] of Object.entries(properties)) {
        argumentsArray.push({
          name: propName,
          description: propSchema.description || `${propName} parameter`,
          required: required.includes(propName),
        })
      }
    }
    return argumentsArray
  } catch (e) {
    logger.warn(
      `Command MCP: Could not load schema for type: ${uniqueName} from ${schemaPath}`
    )
    // The warning above is the actionable half; the cause is detail, and detail
    // belongs behind the verbosity control rather than on everyone's stderr.
    logger.debug(e instanceof Error ? (e.stack ?? e.message) : String(e))
    return []
  }
}

export const pikkuMCP = pikkuSessionlessFunc<void, boolean | undefined>({
  func: async ({ logger, config, getInspectorState }) => {
    const { mcpEndpoints, functions } = await getInspectorState()
    const {
      mcpWiringsFile,
      mcpWiringsMetaFile,
      packageMappings,
      schemaDirectory,
      schema,
    } = config

    const hasMcpContent =
      Object.keys(mcpEndpoints.toolsMeta).length > 0 ||
      Object.keys(mcpEndpoints.resourcesMeta).length > 0 ||
      Object.keys(mcpEndpoints.promptsMeta).length > 0
    // `files` only holds sources that call wireMCPTool/Resource/Prompt, which
    // an addon contributing tools through `wireAddon({ mcp })` never does.
    // Gate on the content, or an addon-only app generates no meta at all.
    if (!hasMcpContent) {
      await removeEmptyWiring(
        logger,
        config.outDir,
        config.mcpWiringsMetaJsonFile,
        mcpWiringsFile,
        mcpWiringsMetaFile
      )
      return undefined
    }

    await writeFileInDir(
      logger,
      mcpWiringsFile,
      serializeFileImports(
        'wireMCPResource',
        mcpWiringsFile,
        mcpEndpoints.files,
        packageMappings
      )
    )

    // Populate arguments for prompts meta before serializing
    const promptsMetaWithArguments = { ...mcpEndpoints.promptsMeta }
    for (const promptMeta of Object.values(promptsMetaWithArguments) as any[]) {
      const functionMeta = functions.meta[promptMeta.pikkuFuncId]
      if (functionMeta) {
        const inputType = functionMeta.inputs?.[0]
        promptMeta.arguments = await generateArgumentsFromSchema(
          inputType || null,
          schemaDirectory || '',
          functions.typesMap,
          logger
        )
      }
    }

    const resources = withWireNames(mcpEndpoints.resourcesMeta)
    const tools = withWireNames(mcpEndpoints.toolsMeta)
    const prompts = withWireNames(promptsMetaWithArguments)
    const wireNames: MCPWireNames = {
      tool: tools.renamed,
      resource: resources.renamed,
      prompt: prompts.renamed,
    }

    const metaData = {
      resourcesMeta: resources.meta,
      toolsMeta: tools.meta,
      promptsMeta: prompts.meta,
      wireNames,
    }

    await writeWiringMeta({
      logger,
      meta: metaData,
      metaJsonFile: config.mcpWiringsMetaJsonFile,
      metaFile: mcpWiringsMetaFile,
      packageMappings,
      supportsImportAttributes: schema?.supportsImportAttributes ?? false,
      serializeMetaTS: ({ importStatement }) =>
        `import { pikkuState } from '@pikku/core/state'
import type {
  MCPResourceMeta,
  MCPToolMeta,
  MCPPromptMeta,
  MCPWireNames,
} from '@pikku/core/mcp'
${importStatement}
pikkuState(null, 'mcp', 'resourcesMeta', metaData.resourcesMeta as MCPResourceMeta)
pikkuState(null, 'mcp', 'toolsMeta', metaData.toolsMeta as MCPToolMeta)
pikkuState(null, 'mcp', 'promptsMeta', metaData.promptsMeta as MCPPromptMeta)
pikkuState(null, 'mcp', 'wireNames', metaData.wireNames as MCPWireNames)`,
    })

    return true
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Finding MCP endpoints',
      commandEnd: 'Found MCP endpoints',
    }),
  ],
})
