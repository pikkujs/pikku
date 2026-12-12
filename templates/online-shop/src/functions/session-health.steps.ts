import { pikkuScenarioStep } from '#pikku/scenarios'

/**
 * Signs in as the first virtual user the app defines and reads its session:
 * sign-in, session cookie, authed RPC and session mapping in one pass.
 *
 * The virtual user is picked here, in the step, because a scenario body can
 * only name a virtual user it spells out. The step sees every virtual user the
 * run signed in on `wire.virtualUsers`.
 */
export const readsOwnSession = pikkuScenarioStep<
  void,
  { email: string; userId: string }
>({
  name: 'readsOwnSession',
  description: 'reads the session of the first virtual user the app defines',
  template: 'reads their own session',
  default: async (_services, _data, { virtualUsers }) => {
    const [virtualUser] = Object.values(virtualUsers ?? {})
    if (!virtualUser) {
      throw new Error(
        'sessionHealthScenario needs at least one run virtual user — run via `pikku scenario run <environment>`'
      )
    }
    const session = await virtualUser.invoke('getSession', {})
    return { email: session.email, userId: session.userId }
  },
})
