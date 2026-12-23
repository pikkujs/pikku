/**
 * Generates type definitions for WebSocket channel wirings
 */
export const serializeChannelTypes = (
  functionTypesImportPath: string,
  middlewareTypesImportPath: string,
  authTypesImportPath: string,
  { addon = false }: { addon?: boolean } = {}
) => {
  return `/**
 * Channel-specific type definitions for tree-shaking optimization
 */

import { ${addon ? '' : 'wireChannel as wireChannelCore, defineRoom as defineRoomCore, '}defineChannelRoutes as defineChannelRoutesCore } from '@pikku/core/channel'
${
  addon
    ? ''
    : `export type { ChannelStore, Channel, RoomDefinition, RoomInput } from '@pikku/core/channel'
import {
  CoreChannel, RoomDefinition, RoomInput,
} from '@pikku/core/channel'\n`
}${addon ? '' : `import { AssertHTTPWiringParams } from '@pikku/core/http'\n`}import type { PikkuFunctionConfig, PikkuFunctionSessionless } from '${functionTypesImportPath}'
import type { PikkuPermission } from '${authTypesImportPath}'
import type { PikkuMiddleware } from '${middlewareTypesImportPath}'
import type { CorePermissionGroup } from '@pikku/core/function'
import type { StandardSchemaV1 } from '@standard-schema/spec'
export type { StandardSchemaV1 } from '@standard-schema/spec'

/**
 * Helper type to infer the output type from a Standard Schema
 */
type InferSchemaOutput<T> = T extends StandardSchemaV1<any, infer Output> ? Output : never

${
  addon
    ? ''
    : `/**
 * Declare a room and check access to each instance with the project's permissions.
 * @example snippet: sheetRoom
 */
export const defineRoom = <const Id extends string, Locations extends StandardSchemaV1 = StandardSchemaV1, Cursor extends StandardSchemaV1=StandardSchemaV1>(
  definition: RoomDefinition<PikkuPermission<RoomInput>, Locations, Cursor> & { id: Id }
) => defineRoomCore(definition)

/**
 * Type definition for WebSocket channels with typed data exchange.
 * Supports connection, disconnection, and message handling.
 * Accepts both session-based (PikkuFunction) and sessionless (PikkuFunctionSessionless) functions.
 *
 * @template ChannelData - Type of data exchanged through the channel
 * @template Channel - String literal type for the channel name
 */
type ChannelWiring<ChannelData, Channel extends string> = CoreChannel<
  ChannelData,
  Channel,
  PikkuFunctionConfig<void, any, 'channel' | 'session' | 'rpc'>,
  PikkuFunctionConfig<void, void, 'channel' | 'session' | 'rpc'>,
  PikkuFunctionConfig<any, any, 'channel' | 'session' | 'rpc'>,
  PikkuPermission<RoomInput>,
  PikkuMiddleware
>
`
}

/**
 * Creates a function that handles WebSocket channel connections.
 * Called when a client connects to a channel.
 *
 * @template Out - Output type for connection response
 * @param func - Function definition, either direct function or configuration object
 * @returns The normalized configuration object
 *
 * @example snippet: channelLifecycle
 */
export const pikkuChannelConnectionFunc = <Out = unknown>(
  func:
    | PikkuFunctionSessionless<void, Out, 'channel' | 'session' | 'rpc'>
    | PikkuFunctionConfig<void, Out, 'channel' | 'session' | 'rpc'>
) => {
  return typeof func === 'function' ? { func } : func
}

/**
 * Creates a function that handles WebSocket channel disconnections.
 * Called when a client disconnects from a channel.
 *
 * @param func - Function definition, either direct function or configuration object
 * @returns The normalized configuration object
 *
 * @example snippet: channelLifecycle
 */
export const pikkuChannelDisconnectionFunc = (
  func:
    | PikkuFunctionSessionless<void, void, 'channel'>
    | PikkuFunctionConfig<void, void, 'channel' | 'session' | 'rpc'>
) => {
  return typeof func === 'function' ? { func } : func
}

/**
 * Configuration object for channel functions with Zod schema validation.
 */
type PikkuChannelFuncConfigWithSchema<
  InputSchema extends StandardSchemaV1,
  OutputSchema extends StandardSchemaV1 | undefined = undefined
> = {
  name?: string
  tags?: string[]
  expose?: boolean
  remote?: boolean
  func: PikkuFunctionSessionless<
    InferSchemaOutput<InputSchema>,
    OutputSchema extends StandardSchemaV1 ? InferSchemaOutput<OutputSchema> : unknown,
    'channel' | 'session' | 'rpc'
  >
  auth?: boolean
  permissions?: CorePermissionGroup<PikkuPermission<InferSchemaOutput<InputSchema>>>
  middleware?: PikkuMiddleware[]
  input: InputSchema
  output?: OutputSchema
}

/**
 * Creates a function that handles WebSocket channel messages.
 * Called when a message is received on a channel.
 *
 * Supports two patterns:
 * 1. Generic types: \`pikkuChannelFunc<Input, Output>({ func: ... })\`
 * 2. Zod schemas: \`pikkuChannelFunc({ input: z.object(...), func: ... })\`
 *
 * @template In - Input type for channel messages (inferred from schema if provided)
 * @template Out - Output type for channel responses (inferred from schema if provided)
 * @param func - Function definition, either direct function or configuration object
 * @returns The normalized configuration object
 *
 * @example snippet: orderStatusChannel
 */
export function pikkuChannelFunc<
  InputSchema extends StandardSchemaV1,
  OutputSchema extends StandardSchemaV1 | undefined = undefined
>(
  config: PikkuChannelFuncConfigWithSchema<InputSchema, OutputSchema>
): PikkuFunctionConfig<InferSchemaOutput<InputSchema>, OutputSchema extends StandardSchemaV1 ? InferSchemaOutput<OutputSchema> : unknown, 'channel' | 'session' | 'rpc'>
export function pikkuChannelFunc<In, Out = unknown>(
  func:
    | PikkuFunctionSessionless<In, Out, 'channel' | 'session' | 'rpc'>
    | PikkuFunctionConfig<In, Out, 'channel' | 'session' | 'rpc'>
): PikkuFunctionConfig<In, Out, 'channel' | 'session' | 'rpc'>
export function pikkuChannelFunc(func: any) {
  return typeof func === 'function' ? { func } : func
}

${
  addon
    ? ''
    : `/**
 * Registers a WebSocket channel with the Pikku framework.
 *
 * @template ChannelData - Type of data associated with the channel
 * @template Channel - String literal type for the channel name
 * @param channel - Channel definition with connection, disconnection, and message handlers
*
* @example snippet: channelWiring
 */
export const wireChannel = <ChannelData, Channel extends string>(
  channel: ChannelWiring<ChannelData, Channel> & AssertHTTPWiringParams<ChannelData, Channel>
) => {
  wireChannelCore(channel as any)
}
`
}
/**
 * Type-safe helper for defining channel message routes that can be composed.
 * Returns the routes record as-is for use with wireChannel's onMessageWiring.
 *
 * @template T - Record of channel route handlers
 * @param routes - The channel routes record
 * @returns The same routes record (identity function for type safety)
 *
 * @example snippet: channelRoutes
 */
export function defineChannelRoutes<T extends Record<string, any>>(routes: T): T {
  return defineChannelRoutesCore(routes)
}


`
}
