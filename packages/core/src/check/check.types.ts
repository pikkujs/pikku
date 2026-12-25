import type { ProjectMeta } from './project-meta.js'

export type CheckSeverity = 'error' | 'warn' | 'info'

/** Something a check has to say about the project. */
export type CheckFinding = {
  /** Names the problem, so an app can turn it off under `validate.rules`. */
  id: string
  severity: CheckSeverity
  message: string
  /** What to do about it. */
  fix: string
  /** The file or folder it is about. Defaults to the project's folder. */
  path?: string
}

export type CheckProblem = Omit<CheckFinding, 'id' | 'severity'>

/** What a check reports with. Only an error fails `pikku validate`. */
export type CheckReport = {
  error: (id: string, problem: CheckProblem) => void
  warn: (id: string, problem: CheckProblem) => void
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
  files: CheckFiles
  /** The project's `pikku.config.json`, frozen. */
  config: Readonly<Record<string, unknown>>
  logger: CheckLogger
}

export type CheckData = {
  /** Set only when the run decides whether the project can ship. */
  release?: { to?: string }
}

export type CheckWire = { report: CheckReport }

export type PikkuCheck = {
  /** What holds when the check passes, as a sentence. */
  title: string
  /** Whether the check means anything here. Left out, it always runs. */
  applies?: (
    services: CheckServices,
    data: CheckData
  ) => boolean | Promise<boolean>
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
