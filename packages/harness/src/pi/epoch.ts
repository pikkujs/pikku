import { randomBytes } from 'node:crypto'
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gitIn } from '../engine/git.js'

const EPOCH = /^[A-Za-z0-9]{1,32}$/

/**
 * The epoch of a worktree's Pi sessions, kept in `<git-dir>/pikku-harness/epoch`. It is made on first
 * use and lives as long as the worktree's git dir, so every run in the same worktree (a retry after a
 * provider limit, a restart) resumes the same session, and a new worktree starts a new one.
 */
export const harnessEpoch = async (
  worktree: string,
  gitBinary?: string
): Promise<string> => {
  const home = join(
    (
      await gitIn(worktree, gitBinary)(['rev-parse', '--absolute-git-dir'])
    ).trim(),
    'pikku-harness'
  )
  const path = join(home, 'epoch')
  const read = async () => (await readFile(path, 'utf8')).trim()
  try {
    const kept = await read()
    if (EPOCH.test(kept)) return kept
    throw new Error(`${path} does not hold an epoch: ${kept.slice(0, 40)}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  await mkdir(home, { recursive: true })
  // written whole beside it, then linked into place, so no reader sees a half-written epoch
  const draft = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(draft, `${randomBytes(6).toString('hex')}\n`, {
      flag: 'wx',
    })
    await link(draft, path)
  } catch (error) {
    // Another run made it first: its epoch is the one.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  } finally {
    await rm(draft, { force: true })
  }
  const made = await read()
  if (!EPOCH.test(made))
    throw new Error(`${path} does not hold an epoch: ${made.slice(0, 40)}`)
  return made
}
