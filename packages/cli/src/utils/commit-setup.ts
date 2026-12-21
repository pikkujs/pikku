import {
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { PikkuCLIConfigError } from './pikku-cli-config-error.js'

export type SetupEdit = { path: string; before?: string; after: string }

const pending = (root: string) => join(root, '.pikku-setup')

export function checkPendingSetup(root: string) {
  const dir = pending(root)
  if (lstatSync(dir, { throwIfNoEntry: false })) {
    throw new PikkuCLIConfigError(
      `Setup is running or was interrupted. If no setup is running, reconcile the files listed in ${dir}/plan.json with their backups before removing ${dir} and retrying.`
    )
  }
}

function checkSource(path: string, expected?: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat && expected === undefined) return
  if (stat?.isFile() && readFileSync(path, 'utf8') === expected)
    return stat.mode & 0o777
  throw new PikkuCLIConfigError(
    `${path} changed during setup. Review it and retry.`
  )
}

// The exclusive directory doubles as a recovery record if the process dies.
// Stage every write before publishing anything. Commit the root config last.
export function commitSetup(root: string, edits: SetupEdit[]) {
  const dir = pending(root)
  try {
    mkdirSync(dir, { mode: 0o700 })
  } catch (error) {
    checkPendingSetup(root)
    throw error
  }
  const undo: (() => void)[] = []
  try {
    const plan = edits.map(({ path, before }, i) => ({
      file: relative(root, path),
      backup: before === undefined ? null : `${i}.original`,
      staged: `${i}.new`,
    }))
    writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan, null, 2))
    for (const [i, { path, before, after }] of edits.entries()) {
      const mode = checkSource(path, before)
      if (before !== undefined)
        writeFileSync(join(dir, plan[i].backup!), before, { mode })
      writeFileSync(join(dir, plan[i].staged), after, { mode })
    }
    for (const [i, { path, before, after }] of edits.entries()) {
      const staged = join(dir, plan[i].staged)
      if (before === undefined) {
        const parent = resolve(dirname(path))
        const first = mkdirSync(parent, { recursive: true })
        if (first) {
          const created: string[] = []
          for (let d = parent; d !== dirname(d); d = dirname(d)) {
            created.push(d)
            if (d === resolve(first)) {
              undo.push(() => created.forEach((folder) => rmdirSync(folder)))
              break
            }
          }
        }
        // Exclusive creation without exposing a partially written file.
        linkSync(staged, path)
      } else {
        checkSource(path, before)
        renameSync(staged, path)
      }
      undo.push(() => {
        checkSource(path, after)
        if (before === undefined) unlinkSync(path)
        else renameSync(join(dir, plan[i].backup!), path)
      })
    }
  } catch (error) {
    // Leave the recovery record intact if an intervening edit prevents rollback.
    for (const restore of undo.reverse()) restore()
    rmSync(dir, { recursive: true })
    throw error
  }
  rmSync(dir, { recursive: true })
}
