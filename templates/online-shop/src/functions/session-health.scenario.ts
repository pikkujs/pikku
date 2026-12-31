import { pikkuScenario } from '#pikku/scenarios'

/**
 * A scenario is a story of RPC calls told through a synthetic virtual user (an
 * "virtualUser" — one exists per virtual user declared with defineVirtualUsers). Every step runs over
 * the REAL transport with the virtual user's session cookie, so a passing scenario
 * proves the deployed API works exactly as a signed-in user would experience it.
 *
 * Run it with `pikku scenario run local` (needs the key `pikku dev` creates —
 * the virtual user plugin in src/auth.ts refuses sign-ins without a signed statement).
 * It signs ANY defined virtual user in and reads their own session: virtual user sign-in,
 * session cookie, authed RPC, and session mapping in one pass — a ready-made
 * health check for staging or production.
 *
 * A scenario body compiles to a graph, so the virtual user is named here and cannot be
 * picked at run time: it is the seeded `visitor`. When you replace `visitor` with your own
 * role virtual users (admin/operator/…), name one of them below.
 */
export const sessionHealthScenario = pikkuScenario<
  void,
  { email: string; userId: string }
>({
  title: 'Session health (scenario)',
  tags: ['scenario'],
  func: async (_services, _input, { scenario, virtualUsers }) => {
    if (!virtualUsers?.visitor) {
      throw new Error(
        'sessionHealthScenario needs the `visitor` virtual user — run via `pikku scenario run <environment>`'
      )
    }
    const session = await scenario.do(
      'a virtual user signs in and reads their session',
      'getSession',
      {},
      { virtualUser: virtualUsers.visitor }
    )
    return { email: session.email, userId: session.userId }
  },
})
