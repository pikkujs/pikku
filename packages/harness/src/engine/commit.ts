import { HarnessInfraError } from './finding.js'
import type { HarnessFix } from './engine.js'
import { gitIn, type Git } from './git.js'

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The default message of a fixer gate's commit: the gate as its scope, and a `Change-Id:` trailer. */
export const fixCommitMessage = ({
  gate,
  changeId,
  message,
}: HarnessFix): string =>
  `style(${oneLine(gate)}): ${oneLine(message)}\n\nChange-Id: ${oneLine(changeId)}\n`

/** HEAD's full message, trimmed; nothing on a branch with no commits. */
const headMessage = async (git: Git) => {
  try {
    return (await git(['log', '-1', '--format=%B'])).trim()
  } catch {
    return ''
  }
}

/**
 * Commits what a fixer gate changed as its own commit. `paths` (as returned by the write guard) are
 * staged first; with nothing staged the commit is refused, unless HEAD already has this very message
 * (same gate, attempt and trailers): a step run again after a crash then returns HEAD instead of failing.
 */
export const commitFixes = async ({
  worktree,
  paths = [],
  gate,
  message,
  gitBinary,
}: {
  worktree: string
  paths?: string[]
  /** The gate whose changes these are. */
  gate: string
  /** The full commit message. */
  message: string
  gitBinary?: string
}): Promise<string> => {
  const git = gitIn(worktree, gitBinary)
  if (paths.length) await git(['add', '-A', '--', ...paths])
  const staged = (await git(['diff', '--cached', '--name-only', '-z'])).trim()
  if (!staged && (await headMessage(git)) === message.trim())
    return (await git(['rev-parse', 'HEAD'])).trim()
  if (!staged)
    throw new HarnessInfraError(
      'empty-commit',
      `Gate ${gate} has nothing staged to commit`
    )
  await git(['commit', '--no-verify', '-q', '-F', '-'], message)
  return (await git(['rev-parse', 'HEAD'])).trim()
}
