import { pikkuFunc } from '#pikku/addon/function'
import {
  executeVirtualUserRun,
  startVirtualUserRun,
} from '@pikku/core/virtual-user'

/**
 * Sends a declared virtual user on a run, as an admin.
 *
 * Needs nothing generated: the declarations and the environments come from the
 * host's meta, and the run uses the host's own services — its run store, agent
 * runner and better-auth (with the `pikkuVirtualUser` plugin) to sign in. So an
 * app with this addon can run its virtual users on any stage the production
 * rule allows, without `scaffold.virtualUser`.
 *
 * The run itself goes on in this process after the answer, and records its own
 * outcome; read it back with `getVirtualUserRuns`.
 *
 * knowledge: decisions/an-admin-virtual-user-run-goes-on-in-this-process.md
 */
export const runVirtualUser = pikkuFunc<
  {
    virtualUserId: string
    disposition?: string
    goals?: string[]
    memory?: Record<string, string>
    seed?: number
    budget?: { steps?: number; mutations?: number; durationMs?: number }
  },
  { runId: string }
>({
  title: 'Run Virtual User',
  description:
    'Starts a run of a declared virtual user against this app and returns its run id at once. The run records its findings itself; read them with getVirtualUserRuns.',
  tags: ['admin:virtual-users'],
  expose: true,
  scopes: ['admin:virtualUsers:run'],
  func: async (
    {
      virtualUserRunStore,
      metaService,
      agentRunner,
      variables,
      logger,
      auth,
      config,
    },
    input,
    { session }
  ) => {
    const started = await startVirtualUserRun({
      store: virtualUserRunStore,
      metaService,
      config: config as { nodeEnv?: string } | undefined,
      virtualUserId: input.virtualUserId,
      disposition: input.disposition,
      seed: input.seed,
      goals: input.goals,
      memory: input.memory,
      startedBy: session?.userId ?? null,
    })
    void (async () => {
      try {
        await executeVirtualUserRun({
          runStore: virtualUserRunStore,
          metaService,
          agentRunner,
          variables,
          logger,
          auth: await auth?.(),
          ...started,
          budget: input.budget,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // executeVirtualUserRun records its own failures; this one happened
        // before it could (signing in), or while it was recording.
        await virtualUserRunStore
          ?.fail(started.runId, message)
          .catch((recordError: unknown) =>
            logger.error(
              `Virtual user run ${started.runId} failed (${message}) and the failure could not be recorded: ${recordError instanceof Error ? recordError.message : String(recordError)}`
            )
          )
      }
    })()
    return { runId: started.runId }
  },
})
