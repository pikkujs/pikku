/**
 * Environment variable a desktop shell uses to tell its sidecar which process
 * it must not outlive.
 */
export const PARENT_PID_ENV = 'PIKKU_PARENT_PID'

/**
 * Environment variable a desktop shell uses to tell its sidecar where the
 * SQLite file, uploaded content and runtime state belong. The shell resolves
 * it from the platform's own app-data location, because a binary launched by
 * double-click has no meaningful working directory.
 */
export const DATA_DIR_ENV = 'PIKKU_DATA_DIR'

export type ParentWatchOptions = {
  /** Where the parent pid is read from. Defaults to `process.env`. */
  env?: Record<string, string | undefined>
  /** Probe for whether a pid is still running. Defaults to signal 0. */
  isAlive?: (pid: number) => boolean
  /**
   * Run when the parent is found to be gone. Defaults to
   * {@link shutDownGracefully}: SIGTERM to ourselves, with a forced exit if
   * the shutdown hangs.
   */
  onOrphaned?: () => void
  intervalMs?: number
}

export type ParentWatch = {
  /** False when no usable parent pid was supplied — the watch is inert. */
  readonly watching: boolean
  readonly parentPid: number | undefined
  /** True only if the poll timer would hold the event loop open. */
  readonly holdsProcessOpen: boolean
  /** Probe immediately rather than waiting for the next interval. */
  checkNow(): void
  stop(): void
}

/**
 * A pid is alive if signalling it succeeds. `EPERM` also means alive — the
 * process exists but belongs to another user — and only `ESRCH` means gone.
 */
const defaultIsAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const parsePid = (raw: string | undefined): number | undefined => {
  if (!raw) return undefined
  if (!/^\d+$/.test(raw)) return undefined
  const pid = Number(raw)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
}

export type GracefulShutdownOptions = {
  /**
   * Raises SIGTERM on this process. Defaults to `process.kill` on POSIX. On
   * Windows a SIGTERM sent with `process.kill` ends the target abruptly and
   * no handler runs, so there it calls the SIGTERM listeners directly and
   * exits when there are none.
   */
  raise?: () => void
  /** Ends the process. Defaults to `process.exit`. */
  exit?: (code: number) => void
  /** Schedules the forced exit. Defaults to `setTimeout`. */
  setTimer?: (run: () => void, ms: number) => unknown
  /** How long the normal shutdown gets before the process is forced out. */
  forceExitAfterMs?: number
}

const raiseSigterm = (exit: (code: number) => void) => {
  if (process.platform !== 'win32') {
    process.kill(process.pid, 'SIGTERM')
    return
  }
  if (process.listenerCount('SIGTERM') === 0) {
    exit(0)
    return
  }
  process.emit('SIGTERM', 'SIGTERM')
}

/**
 * Builds an orphan handler that stops the server the way a signal from the
 * shell would, so the entry's signal handler runs the lifecycle `beforeStop`
 * hooks and stops singleton services. Calling `process.exit` directly skips
 * all of that, and anything the server spawned — a queue, a database, a
 * child app — is left running after the desktop app is gone.
 *
 * If the shutdown hangs, or nothing handles SIGTERM, the process is forced
 * out once `forceExitAfterMs` has passed. That timer is unref-ed so it never
 * holds open a process that has already finished stopping.
 */
export const shutDownGracefully = (
  options: GracefulShutdownOptions = {}
): (() => void) => {
  const exit = options.exit ?? ((code) => process.exit(code))
  const raise = options.raise ?? (() => raiseSigterm(exit))
  const setTimer = options.setTimer ?? setTimeout
  const forceExitAfterMs = options.forceExitAfterMs ?? 10_000

  return () => {
    const timer = setTimer(() => exit(0), forceExitAfterMs)
    ;(timer as { unref?: () => unknown } | undefined)?.unref?.()
    try {
      raise()
    } catch {
      exit(0)
    }
  }
}

/**
 * Stop when the process that spawned us does.
 *
 * Tauri kills its sidecar on a clean exit, but a hard crash of the shell never
 * runs that path. An orphaned pikku server keeps the SQLite file open, and the
 * next launch — which single-instance only guards against a second *shell* —
 * would be a second writer against the same database. Polling the parent is the only portable answer: neither
 * `process.on('disconnect')` (no IPC channel here) nor a closed stdin is
 * reliable across the platforms a desktop build targets.
 *
 * With no parent pid in the environment the watch is inert, so a server run
 * from a terminal or a container behaves exactly as it did before.
 */
export const watchParentProcess = (
  options: ParentWatchOptions = {}
): ParentWatch => {
  const env = options.env ?? process.env
  const isAlive = options.isAlive ?? defaultIsAlive
  const onOrphaned = options.onOrphaned ?? shutDownGracefully()
  const intervalMs = options.intervalMs ?? 1_000

  const parentPid = parsePid(env[PARENT_PID_ENV])

  let timer: ReturnType<typeof setInterval> | undefined
  let fired = false

  const stop = () => {
    if (timer) {
      clearInterval(timer)
      timer = undefined
    }
  }

  const checkNow = () => {
    if (parentPid === undefined || fired) return
    if (isAlive(parentPid)) return
    fired = true
    stop()
    onOrphaned()
  }

  if (parentPid !== undefined) {
    timer = setInterval(checkNow, intervalMs)
    // The watch is a guard, not a reason to stay running: a server that has
    // finished its work must still be allowed to exit.
    timer.unref?.()
  }

  return {
    get watching() {
      return timer !== undefined
    },
    parentPid,
    get holdsProcessOpen() {
      return timer?.hasRef?.() ?? false
    },
    checkNow,
    stop,
  }
}
