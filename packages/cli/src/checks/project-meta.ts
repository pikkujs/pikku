import type {
  FunctionUser,
  ProjectMeta,
  ProjectMetaRecords,
} from '@pikku/core/check'
import type { MetaService } from '@pikku/core/services'
import { functionUsers } from './function-users.js'

const deepFreeze = <T>(value: T): T => {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value
  }
  Object.freeze(value)
  for (const child of Object.values(value)) deepFreeze(child)
  return value
}

const empty = (): ProjectMetaRecords => ({
  functions: {},
  http: {
    get: {},
    post: {},
    put: {},
    delete: {},
    patch: {},
    head: {},
    options: {},
  },
  channels: {},
  messaging: {},
  schedulers: {},
  queues: {},
  triggers: {},
  triggerSources: {},
  mcp: { resources: {}, tools: {}, prompts: {} },
  cli: { programs: {}, renderers: {} },
  workflows: {},
  agents: {},
  secrets: {},
  credentials: {},
  variables: {},
  scopes: {},
  roles: {},
})

type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

/**
 * The meta from records in hand. A test of a check passes only what the check
 * reads: `projectMeta({ functions: { buy: { invokes: ['charge'] } } })`.
 */
export const projectMeta = (
  records: DeepPartial<ProjectMetaRecords> = {}
): ProjectMeta => {
  const meta = deepFreeze(
    structuredClone({ ...empty(), ...records }) as ProjectMetaRecords
  )
  const known = new Map<string, readonly FunctionUser[]>()
  return Object.freeze({
    ...meta,
    usersOf: (functionId: string) => {
      let users = known.get(functionId)
      if (!users) {
        users = deepFreeze(
          functionUsers(
            {
              ...meta,
              mcpTools: meta.mcp.tools,
              mcpResources: meta.mcp.resources,
              mcpPrompts: meta.mcp.prompts,
              cliPrograms: meta.cli.programs,
            },
            functionId
          )
        )
        known.set(functionId, users)
      }
      return users
    },
  })
}

/** The meta a project's `.pikku` holds. A kind that was not generated is empty. */
export const loadProjectMeta = async (
  service: MetaService
): Promise<ProjectMeta> => {
  const [
    functions,
    http,
    channels,
    messaging,
    schedulers,
    queues,
    triggers,
    triggerSources,
    mcp,
    cli,
    workflows,
    agents,
    secrets,
    credentials,
    variables,
    scopes,
    roles,
  ] = await Promise.all([
    service.getFunctionsMeta(),
    service.getHttpMeta(),
    service.getChannelsMeta(),
    service.getMessagingMeta(),
    service.getSchedulerMeta(),
    service.getQueueMeta(),
    service.getTriggerMeta(),
    service.getTriggerSourceMeta(),
    service.getMcpMeta(),
    service.getCliMeta(),
    service.getWorkflowMeta(),
    service.getAgentsMeta(),
    service.getSecretsMeta(),
    service.getCredentialsMeta(),
    service.getVariablesMeta(),
    service.getScopesMeta(),
    service.getSystemRolesMeta(),
  ])
  return projectMeta({
    functions,
    http,
    channels,
    messaging,
    schedulers,
    queues,
    triggers,
    triggerSources,
    mcp,
    cli,
    workflows,
    agents,
    secrets,
    credentials,
    variables,
    scopes,
    roles,
  })
}
