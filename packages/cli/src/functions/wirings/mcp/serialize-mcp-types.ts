/**
 * Generates type definitions for MCP wirings
 */
export const serializeMCPTypes = (
  functionTypesImportPath: string,
  middlewareTypesImportPath: string,
  authTypesImportPath: string,
  { addon = false }: { addon?: boolean } = {}
) => {
  return `/**
 * MCP-specific type definitions for tree-shaking optimization
 */

import { ${addon ? '' : 'wireMCPResource as wireMCPResourceCore, wireMCPPrompt as wireMCPPromptCore, '}MCPResourceResponse, MCPPromptResponse } from '@pikku/core/mcp'
import {
${addon ? '' : `  CoreMCPResource,\n  CoreMCPPrompt,\n`}  MCPToolResponse,${addon ? '' : `\n  AssertMCPResourceURIParams,`}
} from '@pikku/core/mcp'

import type { PikkuFunctionConfig, PikkuFunctionSessionless, InferSchemaOutput } from '${functionTypesImportPath}'
import type { PikkuPermission } from '${authTypesImportPath}'
import type { PikkuMiddleware } from '${middlewareTypesImportPath}'
import type { CorePermissionGroup } from '@pikku/core/function'
import type { StandardSchemaV1 } from '@standard-schema/spec'

/**
 * The MCP runtime, for code that serves the wired tools itself: the tools'
 * metadata, a call into one of them, and the error a failed call throws.
 */
export { getMCPToolsMeta, runMCPTool, MCPError } from '@pikku/core/mcp'

${
  addon
    ? ''
    : `/**
 * Type definition for MCP resources that provide data to AI models.
 *
 * @template In - Input type for the resource request
 * @template URI - URI template string type for compile-time parameter validation
 */
type MCPResourceWiring<In, URI extends string> = CoreMCPResource<PikkuFunctionConfig<In, MCPResourceResponse, 'rpc' | 'session' | 'mcp'>> & { uri: URI }

/**
 * Type definition for MCP prompts that provide templates to AI models.
 *
 * @template In - Input type for the prompt parameters
 */
type MCPPromptWiring<In> = CoreMCPPrompt<PikkuFunctionConfig<In, MCPPromptResponse, 'rpc' | 'session' | 'mcp'>>
`
}
${
  addon
    ? ''
    : `/**
 * Registers an MCP resource with the Pikku framework.
 * Resources provide data that AI models can access.
 *
 * @template In - Input type for the resource request
 * @template URI - URI template string for compile-time parameter validation
 * @param mcpResource - MCP resource definition with data provider function
 *
 * @example snippet: mcpResource
 */
export const wireMCPResource = <In, URI extends string>(
  mcpResource: MCPResourceWiring<In, URI> & AssertMCPResourceURIParams<In, URI>
) => {
  wireMCPResourceCore(mcpResource as any)
}

/**
 * Registers an MCP prompt with the Pikku framework.
 * Prompts provide templates that AI models can use.
 *
 * @template In - Input type for the prompt parameters
 * @param mcpPrompt - MCP prompt definition with template function
 *
 * @example snippet: mcpPrompt
 */
export const wireMCPPrompt = <In>(
  mcpPrompt: MCPPromptWiring<In>
) => {
  wireMCPPromptCore(mcpPrompt as any)
}
`
}
/**
 * Configuration for MCP prompt with Zod schema input validation.
 */
type MCPPromptFuncConfigWithSchema<InputSchema extends StandardSchemaV1> = {
  func: PikkuFunctionSessionless<InferSchemaOutput<InputSchema>, MCPPromptResponse, 'mcp' | 'rpc'>
  name?: string
  input: InputSchema
}

/**
 * Creates a function for handling MCP prompt requests.
 * These functions generate prompt templates for AI models.
 *
 * Supports two patterns:
 * 1. Generic types: \`pikkuMCPPromptFunc<Input>({ func: ... })\`
 * 2. Zod schemas: \`pikkuMCPPromptFunc({ input: z.object(...), func: ... })\`
 *
 * @template In - Input type for the prompt parameters (inferred from schema if provided)
 * @param func - Function definition, either direct function or configuration object
 * @returns The unwrapped function for internal use
 *
 * @example snippet: mcpPrompt
 */
export function pikkuMCPPromptFunc<InputSchema extends StandardSchemaV1>(
  config: MCPPromptFuncConfigWithSchema<InputSchema>
): PikkuFunctionConfig<InferSchemaOutput<InputSchema>, MCPPromptResponse, 'mcp' | 'rpc'>
export function pikkuMCPPromptFunc<In>(
  func:
    | PikkuFunctionSessionless<In, MCPPromptResponse, 'mcp' | 'rpc'>
    | {
        func: PikkuFunctionSessionless<In, MCPPromptResponse, 'mcp' | 'rpc'>
        name?: string
      }
): PikkuFunctionConfig<In, MCPPromptResponse, 'mcp' | 'rpc'>
export function pikkuMCPPromptFunc(func: any): any {
  return typeof func === 'function' ? { func } : func
}

/**
 * Configuration for MCP tool with Zod schema input validation.
 */
type MCPToolFuncConfigWithSchema<InputSchema extends StandardSchemaV1> = {
  func: PikkuFunctionSessionless<InferSchemaOutput<InputSchema>, MCPToolResponse, 'mcp' | 'rpc'>
  description?: string
  tags?: string[]
  title?: string
  summary?: string
  name?: string
  middleware?: PikkuMiddleware[]
  permissions?: CorePermissionGroup<PikkuPermission<InferSchemaOutput<InputSchema>>>
  input: InputSchema
}

/**
 * Creates a function for handling MCP tool invocations.
 * These functions perform actions that AI models can request.
 *
 * Supports two patterns:
 * 1. Generic types: \`pikkuMCPToolFunc<Input>({ func: ... })\`
 * 2. Zod schemas: \`pikkuMCPToolFunc({ input: z.object(...), func: ... })\`
 *
 * @template In - Input type for the tool invocation (inferred from schema if provided)
 * @param func - Function definition, either direct function or configuration object
 * @returns The unwrapped function for internal use
 *
 * @example snippet: mcpSingleTool
 */
export function pikkuMCPToolFunc<InputSchema extends StandardSchemaV1>(
  config: MCPToolFuncConfigWithSchema<InputSchema>
): PikkuFunctionConfig<InferSchemaOutput<InputSchema>, MCPToolResponse, 'mcp' | 'rpc'>
export function pikkuMCPToolFunc<In>(
  func:
    | PikkuFunctionSessionless<In, MCPToolResponse, 'mcp' | 'rpc'>
    | {
      func: PikkuFunctionSessionless<In, MCPToolResponse, 'mcp' | 'rpc'>
      description?: string
      tags?: string[]
      title?: string
      summary?: string
      name?: string
      middleware?: PikkuMiddleware[]
      permissions?: CorePermissionGroup<PikkuPermission<In>>
    }
): PikkuFunctionConfig<In, MCPToolResponse, 'mcp' | 'rpc'>
export function pikkuMCPToolFunc(func: any): any {
  return typeof func === 'function' ? { func } : func
}

/**
 * Configuration for MCP resource with Zod schema input validation.
 */
type MCPResourceFuncConfigWithSchema<InputSchema extends StandardSchemaV1> = {
  func: PikkuFunctionSessionless<InferSchemaOutput<InputSchema>, MCPResourceResponse, 'mcp' | 'rpc'>
  name?: string
  input: InputSchema
}

/**
 * Creates a function for handling MCP resource requests.
 * These functions provide data that AI models can access.
 *
 * Supports two patterns:
 * 1. Generic types: \`pikkuMCPResourceFunc<Input>({ func: ... })\`
 * 2. Zod schemas: \`pikkuMCPResourceFunc({ input: z.object(...), func: ... })\`
 *
 * @template In - Input type for the resource request (inferred from schema if provided)
 * @param func - Function definition, either direct function or configuration object
 * @returns The unwrapped function for internal use
 *
 * @example snippet: mcpResource
 */
export function pikkuMCPResourceFunc<InputSchema extends StandardSchemaV1>(
  config: MCPResourceFuncConfigWithSchema<InputSchema>
): PikkuFunctionConfig<InferSchemaOutput<InputSchema>, MCPResourceResponse, 'mcp' | 'rpc'>
export function pikkuMCPResourceFunc<In>(
  func:
    | PikkuFunctionSessionless<In, MCPResourceResponse, 'mcp' | 'rpc'>
    | {
      func: PikkuFunctionSessionless<In, MCPResourceResponse, 'mcp' | 'rpc'>
      name?: string
    }
): PikkuFunctionConfig<In, MCPResourceResponse, 'mcp' | 'rpc'>
export function pikkuMCPResourceFunc(func: any): any {
  return typeof func === 'function' ? { func } : func
}
`
}
