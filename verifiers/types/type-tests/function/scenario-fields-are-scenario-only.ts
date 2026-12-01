/**
 * Type constraint: the scenario-only config fields are not on an ordinary function
 *
 * `before`, `after`, `skip`, `surfaces` and `requiresVirtualUser` belong to
 * `pikkuScenario` and `pikkuScenarioStep`. A config that sets one anywhere else
 * is a mistake the compiler has to name, rather than a field the runtime
 * silently never reads.
 */

import { pikkuSessionlessFunc } from '#pikku/function'

export const beforeOnAPlainFunction = pikkuSessionlessFunc<void, void>({
  // @ts-expect-error - `before` belongs to pikkuScenario
  before: async () => {},
  func: async () => {},
})

export const afterOnAPlainFunction = pikkuSessionlessFunc<void, void>({
  // @ts-expect-error - `after` belongs to pikkuScenario
  after: async () => {},
  func: async () => {},
})

export const skipOnAPlainFunction = pikkuSessionlessFunc<void, void>({
  // @ts-expect-error - `skip` belongs to pikkuScenario
  skip: 'not yet',
  func: async () => {},
})

export const surfacesOnAPlainFunction = pikkuSessionlessFunc<void, void>({
  // @ts-expect-error - `surfaces` belongs to pikkuScenarioStep
  surfaces: ['default'],
  func: async () => {},
})
