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
