import { pikkuScenarioStep } from '#pikku/scenarios'

/**
 * A refusal is the thing under test, so these steps report the status the API
 * answered with instead of throwing: `invokeRaw` is `invoke` that hands back
 * `{ status, ok, body }`. The scenario then asserts the status it expects with
 * `isAnsweredWith`.
 */
export const asksForAJobById = pikkuScenarioStep<
  { jobId: string },
  { status: number }
>({
  name: 'asksForAJobById',
  description: 'asks for a job by its id and reports the status it was given',
  template: 'asks for job {jobId} by its id',
  virtualUser: true,
  default: async (_services, { jobId }, { virtualUser }) => {
    const { status } = await virtualUser.invokeRaw('getJob', { jobId })
    return { status }
  },
})

export const triesToRaiseAJob = pikkuScenarioStep<
  { customerId: string; title: string },
  { status: number }
>({
  name: 'triesToRaiseAJob',
  description: 'tries to raise a job and reports the status it was given',
  template: 'tries to raise a job for {customerId}',
  virtualUser: true,
  default: async (_services, { customerId, title }, { virtualUser }) => {
    const { status } = await virtualUser.invokeRaw('raiseJob', {
      customerId,
      title,
    })
    return { status }
  },
})

export const isAnsweredWith = pikkuScenarioStep<
  { status: number; expected: number },
  void
>({
  name: 'isAnsweredWith',
  description: 'fails unless the API answered with the expected status',
  template: 'is answered with a {expected}',
  default: async (_services, { status, expected }) => {
    if (status !== expected) {
      throw new Error(`Expected a ${expected}, got ${status}`)
    }
  },
})
