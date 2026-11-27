/** The sorted set of the child runs started for one parent step, by age. */
export const childRunsKey = (keyPrefix: string, parentStepId: string): string =>
  `${keyPrefix}:child-runs:${parentStepId}`
