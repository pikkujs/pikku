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
 * staged and are all that is committed (without them, the whole index); with nothing staged the commit is refused, unless HEAD already has this very message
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
  const literal = (args: string[]) => git(['--literal-pathspecs', ...args])
  const listed = async (args: string[]) =>
    (await literal(args)).split('\0').filter(Boolean)
  if (paths.length) {
    // a path a committed deletion already removed matches nothing, and `git add` refuses such a path
    const known = await listed([
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--',
      ...paths,
    ])
    if (known.length) await literal(['add', '-A', '--', ...known])
  }
  const staged = await listed([
    'diff',
    '--cached',
    '--name-only',
    '--no-renames',
    '-z',
    ...(paths.length ? ['--', ...paths] : []),
  ])
  if (!staged.length && (await headMessage(git)) === message.trim())
    return (await git(['rev-parse', 'HEAD'])).trim()
  if (!staged.length)
    throw new HarnessInfraError(
      'empty-commit',
      `Gate ${gate} has nothing staged to commit`
    )
  // with paths, only they are committed: whatever else sits in the index stays there
  await git(
    [
      '--literal-pathspecs',
      'commit',
      '--no-verify',
      '-q',
      '-F',
      '-',
      ...(paths.length ? ['--only', '--', ...staged] : []),
    ],
    message
  )
  return (await git(['rev-parse', 'HEAD'])).trim()
}
