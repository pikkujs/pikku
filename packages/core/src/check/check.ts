import type {
  CheckData,
  CheckFinding,
  CheckProblem,
  CheckServices,
  CheckSeverity,
  PikkuCheck,
} from './check.types.js'

/**
 * Declares something that has to make sense about a whole project, for
 * `pikku validate` to run. What one file can answer is a lint rule instead.
 *
 * Export it from a `*.check.ts` file; `pikku all` finds it. It is given what
 * was generated about the project, not the app's services, and only reports.
 *
 * @example snippet: check
 */
export const pikkuCheck = (check: PikkuCheck): PikkuCheck => check

/** Long enough for any check that reads, short enough that a stuck one is noticed. */
export const CHECK_TIMEOUT_MS = 120_000

/** Waits for `work`, and rejects when it takes too long. */
export const withinTime = async <T>(
  work: Promise<T>,
  timeoutMs = CHECK_TIMEOUT_MS
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`it took more than ${timeoutMs / 1000}s`)),
      timeoutMs
    )
  })
  try {
    return await Promise.race([work, tooLong])
  } finally {
    clearTimeout(timer)
  }
}

const failed = (title: string, reason: string): CheckFinding => ({
  id: 'check-failed',
  severity: 'error',
  message: `The check "${title}" did not finish: ${reason}`,
  fix: 'Fix the check. Until it finishes, what it looks for is not known.',
})

/**
 * Runs one check and returns what it reported. A check that throws, or takes
 * too long, is an error of its own: it must not look like one that passed.
 *
 * @example snippet: checkTest
 */
export const runCheck = async (
  check: PikkuCheck,
  services: CheckServices,
  data: CheckData = {},
  { timeoutMs = CHECK_TIMEOUT_MS }: { timeoutMs?: number } = {}
): Promise<CheckFinding[]> => {
  const findings: CheckFinding[] = []
  const add =
    (severity: CheckSeverity) => (id: string, problem: CheckProblem) => {
      findings.push({ id, severity, ...problem })
    }
  const report = { error: add('error'), warn: add('warn'), info: add('info') }
  try {
    await withinTime(
      (async () => check.func(services, data, { report }))(),
      timeoutMs
    )
    return [...findings]
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return [...findings, failed(check.title, reason)]
  }
}
