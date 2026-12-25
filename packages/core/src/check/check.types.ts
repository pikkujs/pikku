import type { ProjectMeta } from './project-meta.js'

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

/** The checks a project declares, keyed by export name, as `pikku all` writes them. */
export type ChecksMeta = Record<
  string,
  {
    title: string
    /** Relative to the project's folder. */
    file: string
  }
>
