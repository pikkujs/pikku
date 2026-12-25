import type { MetaService } from '../services/meta-service.js'

/**
 * One use of a function, as `meta.usersOf` lists it.
 */
export type FunctionUser = {
  kind:
    | 'http'
    | 'channel'
    | 'messaging'
    | 'scheduler'
    | 'queue'
    | 'trigger'
    | 'triggerSource'
    | 'mcpTool'
    | 'mcpResource'
    | 'mcpPrompt'
    | 'cli'
    | 'workflow'
    | 'workflowStep'
    | 'agentTool'
    | 'function'
  /** What names the wiring: `GET /todos`, a channel or queue name, a workflow id. */
  name: string
  /** Wiring-specific facts (method, route, auth, cron, step name ...). */
  detail: Record<string, unknown>
  /** The wiring's own middleware chain, as the meta recorded it. */
  middleware: string[]
}

type Read<K extends keyof MetaService> = MetaService[K] extends (
  ...args: never[]
) => Promise<infer T>
  ? T
  : never

/** What `pikku all` generated about a project, by kind. */
export type ProjectMetaRecords = {
  functions: Read<'getFunctionsMeta'>
  /** By method, then route. */
  http: Read<'getHttpMeta'>
  channels: Read<'getChannelsMeta'>
  messaging: Read<'getMessagingMeta'>
  schedulers: Read<'getSchedulerMeta'>
  queues: Read<'getQueueMeta'>
  triggers: Read<'getTriggerMeta'>
  triggerSources: Read<'getTriggerSourceMeta'>
  mcp: Read<'getMcpMeta'>
  cli: Read<'getCliMeta'>
  workflows: Record<
    string,
    Omit<Read<'getWorkflowMeta'>[string], 'steps'> & {
      /** Generated files contain graph nodes. In-memory DSL metadata has steps. */
      nodes?: Record<
        string,
        {
          nodeId: string
          rpcName?: string
          stepName?: string
          flow?: string
          method?: string
          args?: unknown[]
        }
      >
      steps?: Read<'getWorkflowMeta'>[string]['steps']
    }
  >
  agents: Read<'getAgentsMeta'>
  secrets: Read<'getSecretsMeta'>
  credentials: Read<'getCredentialsMeta'>
  variables: Read<'getVariablesMeta'>
  scopes: Read<'getScopesMeta'>
  roles: Read<'getSystemRolesMeta'>
}

/** The generated meta as a check sees it: loaded once, shared and frozen. */
export type ProjectMeta = Readonly<ProjectMetaRecords> & {
  /**
   * Everything in the project that uses a function: its routes, channels,
   * schedules, queues, workflow steps, agents and the functions that call it.
   * What an installed add-on does inside its own package is not included, nor
   * is a client calling an exposed function by name.
   */
  usersOf(functionId: string): readonly FunctionUser[]
}

export type CheckSeverity = 'error' | 'warn' | 'info'

/** Something a check has to say about the project. */
export type CheckFinding = {
  /** Names the problem, so an app can turn it off under `validate.rules`. */
  id: string
  /** Only `error` fails the run. */
  severity: CheckSeverity
  /** What is wrong, naming the thing it is about. */
  message: string
  /** What to do about it. */
  fix: string
  /** The file or folder it is about. Defaults to the project's folder. */
  path?: string
}

export type CheckProblem = Omit<CheckFinding, 'id' | 'severity'>

/** What a check reports with. Only an error fails `pikku validate`. */
export type CheckReport = {
  /** The project cannot work, or ship, like this. */
  error: (id: string, problem: CheckProblem) => void
  /** Probably a mistake, but there are good reasons to do it. */
  warn: (id: string, problem: CheckProblem) => void
  /** Worth knowing. */
  info: (id: string, problem: CheckProblem) => void
}

/** The project's own files, read once and shared by every check. Paths are relative to the project's folder. */
export interface CheckFiles {
  /** The project's folder, absolute. */
  readonly root: string
  exists(path: string): boolean
  /** The text of a file, or undefined when there is none. */
  read(path: string): Promise<string | undefined>
  /** Files matching a glob, sorted, without dependencies and build output. */
  find(pattern: string): Promise<string[]>
}

export type CheckLogger = {
  info(message: string): void
  warn(message: string): void
  debug(message: string): void
}

/** What a check may read. None of the app's own services: nothing of the app is running. */
export type CheckServices = {
  /** Everything Pikku generated about the project, loaded once and frozen. */
  meta: ProjectMeta
  /** The project's source, for what the meta does not say. */
  files: CheckFiles
  /** The project's `pikku.config.json`, frozen. */
  config: Readonly<Record<string, unknown>>
  /** For following a check while writing it. Findings go to `report`. */
  logger: CheckLogger
}

/** What a run tells its checks. */
export type CheckData = {
  /** Set only when the run decides whether the project can ship. `to` is the deploy target, when there is one. */
  release?: { to?: string }
  /** Set only for a check an add-on ships. `name` is what the project wired it as, so its functions are `${addon.name}:…`. */
  addon?: { name: string }
}

/** How a check answers. */
export type CheckWire = {
  /** Says what is wrong. A check that reports nothing passes. */
  report: CheckReport
}

/** One thing that has to make sense about a whole project, declared with `pikkuCheck`. */
export type PikkuCheck = {
  /** What holds when the check passes, as a sentence. */
  title: string
  /**
   * What it looks at: the project (the default), or each package in it, one at
   * a time. A package's `meta` and `config` are its own, and empty if it has none.
   */
  scope?: 'project' | 'package'
  /** Whether the check means anything here. Left out, it always runs. */
  applies?: (
    services: CheckServices,
    data: CheckData
  ) => boolean | Promise<boolean>
  /** Reads the project and reports. It never changes anything. */
  func: (
    services: CheckServices,
    data: CheckData,
    wire: CheckWire
  ) => void | Promise<void>
}
