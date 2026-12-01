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
    const signIn = await auth?.()
    // Not awaited: a run takes minutes. It writes its own outcome, failure
    // included, so the catch only keeps a rejection from escaping the process.
    void executeVirtualUserRun({
      runStore: virtualUserRunStore,
      metaService,
      agentRunner,
      variables,
      logger,
      auth: signIn,
      ...started,
      budget: input.budget,
    }).catch(() => {})
    return { runId: started.runId }
  },
})
