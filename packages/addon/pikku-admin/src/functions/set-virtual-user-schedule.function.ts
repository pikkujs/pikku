import { pikkuFunc } from '#pikku/addon/function'
import {
  resolveDeclaredVirtualUsers,
  serializeVirtualUserSchedule,
  writeVirtualUserSchedule,
} from '@pikku/core/virtual-user'

/**
 * Says how often a virtual user uses the app on its own, as an admin.
 *
 * The same rules as starting a run, read from the host's meta: an unknown or
 * acted-upon virtual user is refused, and so is enabling one where runs are
 * refused (production). Every field left out keeps what it had.
 */
export const setVirtualUserSchedule = pikkuFunc<
  {
    virtualUserId: string
    enabled?: boolean
    disposition?: string
    goals?: string[]
    budget?: { steps?: number; mutations?: number; durationMs?: number } | null
    minIntervalMs?: number
    maxIntervalMs?: number
    nextRunAt?: string
  },
  any
>({
  title: 'Set Virtual User Schedule',
  description:
    'Turns a virtual user’s own visits on or off and sets how often they happen. Fields left out keep their current value.',
  tags: ['admin:virtual-users'],
  expose: true,
  scopes: ['admin:virtualUsers:schedule'],
  func: async ({ virtualUserScheduleStore, metaService, config }, input) => {
    const { virtualUsers, environments } = await resolveDeclaredVirtualUsers({
      metaService,
    })
    const schedule = await writeVirtualUserSchedule({
      store: virtualUserScheduleStore,
      virtualUsers,
      environments,
      config: config as { nodeEnv?: string } | undefined,
      ...input,
    })
    return serializeVirtualUserSchedule(schedule, virtualUsers)
  },
})
