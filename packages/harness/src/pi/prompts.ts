/** A session picked up again after its process ended early, with no findings to give it. */
export const CONTINUE_PROMPT =
  'Your last run ended before you stopped (the process was interrupted). Look at `git status` and `git log` to see where you were, carry on with the work, commit, and stop.'

/** The message of a resumed session: the findings of the checks. */
export const resumePrompt = (feedback: string) =>
  `${feedback.trim()}\n\nFix these, commit, and stop. The checks run again after you stop.`

/**
 * A new session for work whose earlier session cannot be resumed: the prompt as first given, the
 * commits already on the branch, and the findings that sent it back.
 */
export const freshRestartPrompt = ({
  prompt,
  gitLog,
  feedback,
}: {
  prompt: string
  gitLog: string
  feedback?: string
}): string =>
  [
    prompt,
    '',
    '# Where you are',
    '',
    'You worked on this before, but that conversation is gone. Your earlier work is in this worktree; these are the commits on its branch, newest first:',
    '',
    gitLog.trim() || '(no commits yet)',
    '',
    ...(feedback
      ? [
          '# What the checks found',
          '',
          feedback.trim(),
          '',
          'Fix these, build anything still missing, commit, and stop.',
        ]
      : [
          'Look at `git status`, build what is still missing, commit, and stop.',
        ]),
  ].join('\n')
