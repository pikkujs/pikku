import { pikkuScenarioStep } from '#pikku/scenarios'

/**
 * A suffix no earlier run used. The clock lives in a step because a scenario
 * body is compiled to a graph and cannot read it: the body would otherwise
 * give a different answer every time it replayed.
 */
export const mintsAUniqueSuffix = pikkuScenarioStep<void, { suffix: string }>({
  name: 'mintsAUniqueSuffix',
  description: 'mints a suffix that no earlier run used',
  template: 'mints a unique suffix',
  default: async () => ({ suffix: String(Date.now()).slice(-8) }),
})
