import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

type ProcessInfo = { startTime: string; group: number; zombie: boolean }

const fromProc = async (pid: number): Promise<ProcessInfo | undefined> => {
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8')
  // the command name (field 2) is in parentheses and may hold spaces or parentheses itself
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  return {
    startTime: fields[19]!,
    group: Number(fields[2]),
    zombie: fields[0] === 'Z',
  }
}

const fromPs = async (pid: number): Promise<ProcessInfo | undefined> => {
  const { stdout } = await promisify(execFile)(
    '/bin/ps',
    ['-o', 'pgid=,stat=,lstart=', '-p', String(pid)],
    // the start time is compared as text, so it must not follow the caller's locale or time zone
    { env: { LC_ALL: 'C', TZ: 'UTC' } }
  )
  const [group, state, ...started] = stdout.trim().split(/\s+/)
  return started.length
    ? {
        startTime: started.join(' '),
        group: Number(group),
        zombie: state!.startsWith('Z'),
      }
    : undefined
}

const processInfo = (pid: number) =>
  (existsSync('/proc/self/stat') ? fromProc(pid) : fromPs(pid)).catch(
    () => undefined
  )

/**
 * When a process started, which tells it from a later one given the same pid: clock ticks since boot
 * where there is a `/proc`, else the date `ps` prints. Undefined where neither can say.
 */
export const processStartTime = async (
  pid: number
): Promise<string | undefined> => (await processInfo(pid))?.startTime

/** A process's group; undefined where it cannot be read. */
export const processGroupOf = async (
  pid: number
): Promise<number | undefined> => {
  const group = (await processInfo(pid))?.group
  return group !== undefined && Number.isInteger(group) && group > 0
    ? group
    : undefined
}

const zombie = async (pid: number) => (await processInfo(pid))?.zombie ?? false

const signalled = (target: number, signal: NodeJS.Signals | 0) => {
  try {
    process.kill(target, signal)
    return true
  } catch (error) {
    // EPERM: it is there, but not ours to signal
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The process is running (an exited process not yet reaped is not). */
export const isAlive = async (pid: number) =>
  signalled(pid, 0) && !(await zombie(pid))

/** Some process of the group is still there. */
export const groupAlive = (pgid: number) => signalled(-pgid, 0)

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

const waitGone = async (pgid: number, ms: number) => {
  const until = Date.now() + ms
  while (groupAlive(pgid)) {
    if (Date.now() >= until) return false
    await pause(Math.min(50, ms))
  }
  return true
}

/**
 * Stops a whole process group: SIGTERM, then SIGKILL once `graceMs` has passed with any member
 * left. Resolves when the group is gone (or a short wait after SIGKILL). Returns how it ended.
 */
export const stopGroup = async (
  pgid: number,
  graceMs: number
): Promise<'gone' | 'terminated' | 'killed'> => {
  if (!groupAlive(pgid)) return 'gone'
  signalled(-pgid, 'SIGTERM')
  if (await waitGone(pgid, graceMs)) return 'terminated'
  signalled(-pgid, 'SIGKILL')
  await waitGone(pgid, 2_000)
  return 'killed'
}

/** Process groups started here; if this process exits or is stopped by SIGTERM or SIGINT they go with it. */
const liveGroups = new Set<number>()
let exitHooked = false
let signalsHooked = false

/** How long tracked groups get to clean up after SIGTERM when this process exits or is stopped. */
const STOP_GRACE_MS = 2_000

/** Blocks this thread for `ms`: an exit or signal handler cannot wait for a timer. */
const block = (ms: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * Stops every tracked group without leaving the handler: SIGTERM first, so a leader that started
 * process groups of its own (Pi's tool calls run detached) stops them, then SIGKILL for whatever is
 * left after the grace.
 */
const stopLiveGroups = () => {
  const groups = [...liveGroups]
  for (const group of groups) signalled(-group, 'SIGTERM')
  const until = Date.now() + STOP_GRACE_MS
  while (groups.some(groupAlive) && Date.now() < until) block(20)
  for (const group of groups) signalled(-group, 'SIGKILL')
}

/**
 * A signal ends this process without an `exit` event, so the groups are stopped on SIGTERM and SIGINT
 * too (not SIGHUP: under nohup a handler would undo the ignore). A listener stops the default exit,
 * so when no other listener handles the signal it is raised again and the process ends as it would
 * have. A process that handles the signal and goes on is hooked again by its next tracked group.
 */
const hookSignals = () => {
  if (signalsHooked) return
  signalsHooked = true
  const handlers = (['SIGTERM', 'SIGINT'] as const).map((signal) => {
    const handler = () => {
      for (const [hooked, listener] of handlers) process.off(hooked, listener)
      signalsHooked = false
      stopLiveGroups()
      if (!process.listenerCount(signal)) process.kill(process.pid, signal)
    }
    return [signal, handler] as const
  })
  for (const [signal, handler] of handlers) process.on(signal, handler)
}

/** Records a group this process started, so it is killed when this process exits or is stopped, and never taken for an orphan. */
export const trackGroup = (pgid: number) => {
  liveGroups.add(pgid)
  hookSignals()
  if (exitHooked) return
  exitHooked = true
  process.once('exit', stopLiveGroups)
}

export const untrackGroup = (pgid: number) => liveGroups.delete(pgid)

/** What a lock file records about a process group started here: Pi in a worktree (`pi.lock`) or a gate's tool. */
export type ProcessLock = {
  pid: number
  /** The process is started as the leader of its own group, so this equals `pid`. */
  pgid: number
  /** `processStartTime(pid)` when it was started; absent where it cannot be read. */
  startTime?: string
  /** Pi's session. */
  sessionId?: string
  /** A gate's tool, redacted. */
  tool?: string
  startedAt: string
}

export const readLock = async (
  path: string
): Promise<ProcessLock | undefined> => {
  try {
    const lock = JSON.parse(await readFile(path, 'utf8')) as ProcessLock
    return Number.isInteger(lock.pid) &&
      Number.isInteger(lock.pgid) &&
      lock.pid > 1 &&
      lock.pgid > 1
      ? lock
      : undefined
  } catch {
    return undefined
  }
}

export const writeLock = (path: string, lock: ProcessLock) =>
  writeFile(path, `${JSON.stringify(lock)}\n`)

/** Removes the lock if it is still the one `pid` wrote. */
export const removeLock = async (path: string, pid: number) => {
  const lock = await readLock(path)
  if (lock && lock.pid !== pid) return
  await rm(path, { force: true })
}

export type OrphanOutcome =
  | { action: 'none' }
  | {
      action: 'killed'
      lock: ProcessLock
      how: 'gone' | 'terminated' | 'killed'
    }
  | { action: 'stale'; lock: ProcessLock }

/**
 * Before a launch: a lock left by a Pi or a tool that is still running (same pid and same start
 * time) means an earlier process of ours died without stopping it, so its whole group is stopped. A
 * lock whose pid is gone or now belongs to another process (a different start time) is only removed.
 */
export const clearOrphan = async (
  path: string,
  graceMs: number
): Promise<OrphanOutcome> => {
  const raw = await readFile(path, 'utf8').catch(() => undefined)
  if (raw === undefined) return { action: 'none' }
  const lock = await readLock(path)
  if (!lock) {
    await rm(path, { force: true })
    return { action: 'none' }
  }
  const startTime = await processStartTime(lock.pid)
  // Where no start time can be read at all, nothing tells a leftover from a stranger: kill nothing.
  const readable = (await processStartTime(process.pid)) !== undefined
  const same =
    lock.pid !== process.pid &&
    lock.startTime !== undefined &&
    startTime === lock.startTime &&
    (await isAlive(lock.pid))
  // Pi itself is gone but what it started still runs: the kernel does not hand out a pid while a
  // group of that number exists, so the group is still the one Pi led.
  const leftovers =
    !same &&
    readable &&
    startTime === undefined &&
    !signalled(lock.pid, 0) &&
    lock.pgid === lock.pid &&
    lock.pid !== process.pid &&
    groupAlive(lock.pgid)
  if (!same && !leftovers) {
    await rm(path, { force: true })
    return { action: 'stale', lock }
  }
  const how = await stopGroup(lock.pgid, graceMs)
  await rm(path, { force: true })
  return { action: 'killed', lock, how }
}

/**
 * The same for a directory of locks (`<pid>.lock`), one per tool: each lock left by a group this
 * process is not running is cleared as `clearOrphan` clears one. Returns what was found.
 */
export const clearOrphans = async (
  dir: string,
  graceMs: number
): Promise<OrphanOutcome[]> => {
  const names = await readdir(dir).catch(() => [] as string[])
  const found: OrphanOutcome[] = []
  for (const name of names) {
    const pid = Number(name.replace(/\.lock$/, ''))
    if (!name.endsWith('.lock') || liveGroups.has(pid)) continue
    const outcome = await clearOrphan(join(dir, name), graceMs)
    if (outcome.action !== 'none') found.push(outcome)
  }
  return found
}
