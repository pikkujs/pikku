/**
 * The only code that writes to the user's source. A mutant is only ever put
 * into a file that still reads as it did when the mutant was generated, and is
 * only ever taken out of a file that still reads as the command left it.
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * Written before a file is touched, so that a run which dies without a chance to
 * restore (SIGKILL, out of memory, power) can be repaired by the next one. It
 * sits in the project root rather than `.pikku`, which is safe to delete.
 */
export const RECOVERY_FILE = '.pikku-mutate-recovery.json'

interface Recovery {
  pid: number
  /** Path relative to the project root. */
  file: string
  original: string
  mutated: string
}

/** Held by the one run that may mutate this project, from start to finish. */
export const LOCK_FILE = '.pikku-mutate.lock'

export class SourceChangedError extends Error {}

const readIfPresent = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export const createSourceGuard = (rootDir: string) => {
  const recoveryPath = join(rootDir, RECOVERY_FILE)
  const lockPath = join(rootDir, LOCK_FILE)
  let active: Recovery | undefined

  const forget = () => rmSync(recoveryPath, { force: true })

  return {
    /**
     * Take the project for this run. Two runs in one project would share the
     * recovery record, and the second one's record would replace the first's.
     */
    claim(): void {
      for (let attempt = 0; ; attempt++) {
        try {
          writeFileSync(lockPath, String(process.pid), { flag: 'wx' })
          return
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
        const holder = Number.parseInt(readIfPresent(lockPath) ?? '', 10)
        if (
          holder !== process.pid &&
          Number.isInteger(holder) &&
          isRunning(holder)
        )
          throw new Error(
            `Another scenario mutate (pid ${holder}) is running in this project. Wait for it to finish. ` +
              `If that process is not scenario mutate, delete ${LOCK_FILE}.`
          )
        // Left by a run that died, or half written.
        if (attempt > 0) throw new Error(`Could not take ${LOCK_FILE}.`)
        rmSync(lockPath, { force: true })
      }
    },

    release(): void {
      if (readIfPresent(lockPath) === String(process.pid))
        rmSync(lockPath, { force: true })
    },

    /** Put `mutated` into `file`, which must still read as `original`. */
    apply(file: string, original: string, mutated: string): void {
      const path = resolve(rootDir, file)
      if (readIfPresent(path) !== original) {
        throw new SourceChangedError(
          `${file} changed while scenario mutate was running, so its mutants no longer fit it. Run the command again.`
        )
      }
      const recovery = { pid: process.pid, file, original, mutated }
      const partial = `${recoveryPath}.tmp`
      writeFileSync(partial, JSON.stringify(recovery))
      renameSync(partial, recoveryPath)
      active = recovery
      writeFileSync(path, mutated)
    },

    /** Take the current mutant out. Does nothing when none is in. */
    restore(): void {
      if (!active) return
      const { file, original, mutated } = active
      active = undefined
      const path = resolve(rootDir, file)
      const current = readIfPresent(path)
      if (current === mutated) writeFileSync(path, original)
      else if (current !== original) {
        throw new SourceChangedError(
          `${file} changed while a mutant was in it, so it was left as it is and may still hold the mutant. ` +
            `Its content from before the mutant is in ${RECOVERY_FILE} ("original"). ` +
            `Fix the file, then delete ${RECOVERY_FILE}.`
        )
      }
      forget()
    },

    /**
     * Repair what an earlier run left behind. Returns the file it restored, and
     * throws when it cannot tell that restoring is safe.
     */
    recover(): string | undefined {
      const saved = readIfPresent(recoveryPath)
      if (saved === undefined) return undefined
      const { pid, file, original, mutated } = JSON.parse(saved) as Recovery
      if (pid !== process.pid && isRunning(pid)) {
        throw new Error(
          `Another scenario mutate (pid ${pid}) has a mutant in ${file}. Wait for it to finish. ` +
            `If that process is not scenario mutate, delete ${RECOVERY_FILE} after checking ${file}.`
        )
      }
      const path = resolve(rootDir, file)
      const current = readIfPresent(path)
      if (current === mutated) {
        writeFileSync(path, original)
        forget()
        return file
      }
      if (current !== original) {
        throw new SourceChangedError(
          `An earlier scenario mutate stopped with a mutant in ${file}, and the file has changed since. ` +
            `Compare it with "original" in ${RECOVERY_FILE}, fix it, then delete ${RECOVERY_FILE}.`
        )
      }
      forget()
      return undefined
    },
  }
}
