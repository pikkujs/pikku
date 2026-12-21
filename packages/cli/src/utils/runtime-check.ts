/**
 * Whether this process can run the CLI, or has to hand over to bun.
 *
 * The CLI runs on bun only. The bin keeps its node shebang so `npx pikku` and a
 * plain `pikku` script still work: started on node, it re-runs itself on bun.
 */

export const MIN_BUN = [1, 5] as const

/** Set on the re-executed child, so a `bun` that is not really bun cannot loop. */
export const RUNTIME_REEXEC_ENV = 'PIKKU_RUNTIME_REEXEC'

export type RuntimeDecision =
  | { action: 'run' }
  | { action: 'reexec-bun' }
  | { action: 'refuse'; message: string }

export interface RuntimeFacts {
  /** `process.versions.bun`, undefined under node. */
  bunVersion?: string
  /** Whether this process is already the re-executed child. */
  reexecuted: boolean
}

export const bunMissingMessage = (): string =>
  `pikku runs on Bun ${MIN_BUN.join('.')} or later, and no bun was found on PATH. ` +
  `Install it from https://bun.sh and run the same command again.`

export const bunTooOldMessage = (bunVersion: string): string =>
  `pikku runs on Bun ${MIN_BUN.join('.')} or later, and this is Bun ${bunVersion}. ` +
  `Run \`bun upgrade\`, then run the same command again.`

export const decideRuntime = ({
  bunVersion,
  reexecuted,
}: RuntimeFacts): RuntimeDecision => {
  if (!bunVersion) {
    return reexecuted
      ? { action: 'refuse', message: bunMissingMessage() }
      : { action: 'reexec-bun' }
  }
  const [major = 0, minor = 0] = bunVersion.split('.').map(Number)
  const [minMajor, minMinor] = MIN_BUN
  return major > minMajor || (major === minMajor && minor >= minMinor)
    ? { action: 'run' }
    : { action: 'refuse', message: bunTooOldMessage(bunVersion) }
}
