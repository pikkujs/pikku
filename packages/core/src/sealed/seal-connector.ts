import type { StandardSchemaV1 } from '@standard-schema/spec'
import { ConsoleLogger } from '../services/logger-console.js'
import { LocalSecretService } from '../services/local-secrets.js'
import { LocalVariablesService } from '../services/local-variables.js'
import type {
  CoreConfig,
  CoreSingletonServices,
  CreateSingletonServices,
  CreateWireServices,
} from '../types/core.types.js'
import type { sealAgents } from '../wirings/agent/sealed-agents.js'
import { SealedContentService } from './sealed-content.js'
import {
  SealedInputError,
  serveSealed,
  type SealedContext,
} from './sealed-fetch.js'

type SealedAction = {
  input?: StandardSchemaV1
  func: (services: any, input: any, wire: any) => unknown
}

export type SealedConnector = {
  /** A `new AsyncLocalStorage()`, which tells calls side by side apart. */
  context: SealedContext
  actions: Record<string, SealedAction>
  /** The name of its one secret or credential, and the field of it the key goes in when it is an object. */
  key?: { name: string; field?: string }
  /** What its variables are when nobody sets them. */
  defaults?: Record<string, string>
  /** What `sealAgents` made of its agents. Left out, `rpc.agent` is not there, nor in its file. */
  agents?: ReturnType<typeof sealAgents>
  createSingletonServices?: CreateSingletonServices<any, any>
  createWireServices?: CreateWireServices<any, any, any>
}

const checked = async (schema: StandardSchemaV1, input: unknown) => {
  const result = await schema['~standard'].validate(input)
  if (result.issues) throw new SealedInputError()
  return result.value
}

/**
 * Makes one module of a connector, for a host that runs code nobody there has
 * read. `pikku all` generates the call to it. The connector gets its services
 * as in an app, but no network of its own and never its key.
 */
export const sealConnector = ({
  context,
  actions,
  key: slot,
  defaults,
  agents,
  createSingletonServices,
  createWireServices,
}: SealedConnector) =>
  serveSealed(async ({ action, input, settings, key }) => {
    const chosen = Object.hasOwn(actions, action) ? actions[action] : undefined
    if (!chosen) throw new SealedInputError()
    const data = chosen.input ? await checked(chosen.input, input) : input

    const value = slot?.field && key ? { [slot.field]: key } : key
    const variables = new LocalVariablesService({ ...defaults, ...settings })
    const secrets = new LocalSecretService(new LocalVariablesService({}))
    if (slot && value !== undefined) await secrets.setSecret(slot.name, value)
    const base = {
      logger: new ConsoleLogger(),
      variables,
      secrets,
      content: new SealedContentService(),
    }
    const wire = {
      getCredential: async <T>(name: string) =>
        name === slot?.name && value !== undefined ? (value as T) : null,
      ...(agents && { rpc: { agent: agents(base) } }),
    }
    const config: CoreConfig = {}
    const services: Partial<CoreSingletonServices> = {
      ...base,
      ...(await createSingletonServices?.(config, base)),
    }
    return chosen.func(
      { ...services, ...(await createWireServices?.(services, wire)) },
      data,
      wire
    )
  }, context)
