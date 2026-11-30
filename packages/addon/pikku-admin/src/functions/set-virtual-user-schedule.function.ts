import { pikkuFunc } from '#pikku/addon/function'
import { declaredVirtualUsers } from '../lib/declared-virtual-users.js'
import {
  SetVirtualUserScheduleInput,
  SetVirtualUserScheduleOutput,
} from '../lib/virtual-user.schemas.js'

/**
 * Says how often a declared virtual user uses the host on its own.
 *
 * Core's `writeVirtualUserSchedule`, the body the scaffold's
 * `setVirtualUserSchedule` runs: an undeclared or acted-upon virtual user is
 * refused, and enabling one in production is refused. The row is only a
 * cadence; the scaffold's tick, once wired, is what acts on it.
 *
 * SECURITY: its own scope, and the most powerful one here. Starting a run
 * spends money once with a caller present; a schedule spends it repeatedly with
 * nobody there.
 */
export const setVirtualUserSchedule = pikkuFunc({
  title: 'Set a Virtual User Schedule',
  description:
    'Says how often a declared virtual user should use this application on its own. Off until enabled, and every field left out keeps what it already had.',
  tags: ['admin:virtual-users'],
  expose: true,
  scopes: ['admin:virtualUsers:schedule'],
  input: SetVirtualUserScheduleInput,
  output: SetVirtualUserScheduleOutput,
  func: async ({ virtualUserScheduleStore, config }, input) => {
    const { virtualUsers, environments } = declaredVirtualUsers()
    const core = await import('@pikku/core/virtual-user')
    const schedule = await core.writeVirtualUserSchedule({
      store: virtualUserScheduleStore,
      virtualUsers,
      environments,
      config: config as { nodeEnv?: string } | undefined,
      ...input,
    })
    return core.serializeVirtualUserSchedule(schedule, virtualUsers)
  },
})
