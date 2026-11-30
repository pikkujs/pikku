import { pikkuFunc } from '#pikku/addon/function'
import {
  declaredVirtualUsers,
  VIRTUAL_USER_RUN_QUEUE,
} from '../lib/declared-virtual-users.js'
import {
  RunVirtualUserInput,
  RunVirtualUserOutput,
} from '../lib/virtual-user.schemas.js'

/**
 * Turns a declared virtual user loose on the host now.
 *
 * The same run `scaffold.virtualUser`'s `runVirtualUser` starts: the record and
 * the production refusal are core's `startVirtualUserRun`, and the run itself is
 * handed to the scaffold's `pikku-virtual-user-runs` worker. Without a queue the
 * app is one process, so the run is started in it, as the scaffold does.
 *
 * SECURITY: its own scope, separate from reading. A run acts as a real user
 * against the real API, and an adversarial one is trying to break things.
 */
export const runVirtualUser = pikkuFunc({
  title: 'Run a Virtual User',
  description:
    'Turns a declared virtual user loose on this application and records what it finds. Returns at once with a run id; the run appears in getVirtualUserRuns.',
  tags: ['admin:virtual-users'],
  expose: true,
  scopes: ['admin:virtualUsers:run'],
  input: RunVirtualUserInput,
  output: RunVirtualUserOutput,
  func: async (
    {
      virtualUserRunStore,
      queueService,
      config,
      metaService,
      agentRunner,
      variables,
      logger,
      auth,
    },
    input,
    { session }
  ) => {
    const { virtualUsers, environments, runWorker } = declaredVirtualUsers()
    // A job on a queue nothing consumes parks its run at `running` forever,
    // with nothing to say why, so it is refused before anything is recorded.
    if (queueService && !runWorker) {
      throw new Error(
        `Nothing consumes the ${VIRTUAL_USER_RUN_QUEUE} queue, so a run would never start — turn on \`scaffold.virtualUser\` in pikku.config.json and run \`pikku all\`.`
      )
    }
    // Loaded here, not at the top: the barrel reaches the virtual-user runtime,
    // which no app that only wires this addon should load at boot.
    const core = await import('@pikku/core/virtual-user')
    const started = await core.startVirtualUserRun({
      store: virtualUserRunStore,
      virtualUsers,
      environments,
      config: config as { nodeEnv?: string } | undefined,
      virtualUserId: input.virtualUserId,
      disposition: input.disposition,
      seed: input.seed,
      goals: input.goals,
      memory: input.memory,
      startedBy: session?.userId ?? null,
    })
    const job = { ...started, budget: input.budget }

    if (queueService) {
      // One attempt: a redelivery is a second, different outing writing into a
      // record that already has an outcome.
      await queueService.add(VIRTUAL_USER_RUN_QUEUE, job, {
        attempts: 1,
        pikkuUserId: session?.userId,
      })
    } else {
      // Not awaited: a run takes minutes. It records its own outcome, so the
      // catch only keeps a rejection from taking the process down.
      void core
        .executeVirtualUserRun({
          runStore: virtualUserRunStore,
          metaService,
          agentRunner,
          variables,
          logger,
          auth: await auth?.(),
          virtualUsers,
          createVirtualUsers: (options) =>
            core.createHttpVirtualUsers({ ...options, virtualUsers }),
          ...job,
        })
        .catch(() => {})
    }

    return { runId: started.runId }
  },
})
