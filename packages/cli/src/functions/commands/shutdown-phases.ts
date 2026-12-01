/**
 * Runs the steps of a server's shutdown in order. A step that fails is logged
 * and the rest still run, so a failed `beforeStop` hook does not leave the
 * singleton services, the server or `afterStop` unstopped.
 */
export const runShutdownPhases = async (
  logger: { error(message: string): void },
  what: string,
  phases: ReadonlyArray<readonly [name: string, run: () => unknown]>
): Promise<void> => {
  for (const [name, run] of phases) {
    try {
      await run()
    } catch (error) {
      logger.error(
        `Error stopping ${what} (${name}): ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
}

/**
 * Makes every way into a shutdown share one run of it, so one that starts while
 * another is stopping does not run the stop hooks again. The first call's
 * arguments are the ones used.
 */
export const shutdownOnce = <Args extends unknown[]>(
  shutdown: (...args: Args) => Promise<void>
): ((...args: Args) => Promise<void>) => {
  let running: Promise<void> | undefined
  return (...args) => (running ??= shutdown(...args))
}
