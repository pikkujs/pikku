import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Logger } from '@pikku/core/services'

/**
 * Set by a `pikku all` on the child passes it runs over its own packages: the
 * pid of the run that holds the lock on their behalf. A root project's main
 * package writes into the root's output directory, so its pass meets the
 * root's lock, and waiting on it would wait on its own parent (DEV-247, #2624).
 */
export const CODEGEN_LOCK_PARENT_ENV = 'PIKKU_CODEGEN_LOCK_PARENT'

const POLL_MS = 200
const WAIT_MS = 5 * 60_000

/**
 * A killed process whose parent is gone and never reaps it (a container whose
 * init does not wait on orphans) stays a zombie, and `kill(pid, 0)` still
 * succeeds on it. It runs nothing, so it holds nothing.
 */
const isZombie = (pid: number): boolean => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')
  } catch {
    return false
  }
}

export const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
  return !isZombie(pid)
}

/**
 * The same on macOS, which has no `/proc`. It starts a process, so only a run
 * that is waiting for the lock asks, and not every caller of `isRunning`.
 */
const isMacZombie = (pid: number): boolean =>
  process.platform === 'darwin' &&
  (
    spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })
      .stdout ?? ''
  ).startsWith('Z')

const lockFileFor = (outDir: string): string =>
  join(
    dirname(outDir),
    '.tmp',
    `pikku-all-${createHash('sha256').update(outDir).digest('hex').slice(0, 16)}.lock`
  )

const readHolder = (file: string): number | undefined => {
  try {
    if (Date.now() - statSync(file).mtimeMs > WAIT_MS) return undefined
    const pid = Number(readFileSync(file, 'utf8'))
    return pid && (!isRunning(pid) || isMacZombie(pid)) ? undefined : pid
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw error
  }
}

/**
 * Runs `work` as the only `pikku all` on this output directory. Two at once write
 * over each other and leave a tree neither of them produced, so the later one
 * waits. A holder that died, however it died, gives the lock up by no longer
 * being a running pid.
 */
export const withCodegenLock = async <T>(
  logger: Logger,
  outDir: string,
  work: (ownsLock: boolean) => Promise<T>
): Promise<T> => {
  const file = lockFileFor(outDir)
  mkdirSync(dirname(file), { recursive: true })
  const deadline = Date.now() + WAIT_MS
  let waiting = false
  for (;;) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const holder = readHolder(file)
    if (
      holder === process.pid ||
      // oxlint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
      (holder && String(holder) === process.env[CODEGEN_LOCK_PARENT_ENV])
    ) {
      return work(false)
    }
    if (holder === undefined) {
      rmSync(file, { force: true })
      continue
    }
    if (Date.now() > deadline) {
      throw new Error(`Another pikku all (pid ${holder}) is still running`)
    }
    if (!waiting && holder) {
      waiting = true
      logger.info(`Waiting for pikku all (pid ${holder}) to finish`)
    }
    await sleep(POLL_MS)
  }
  try {
    return await work(true)
  } finally {
    rmSync(file, { force: true })
  }
}
