// A scenario names who takes each step through the virtual users it is handed.
// Destructured first (`const { dana, theo } = virtualUsers`), the option is a
// bare identifier, and the step still belongs to that virtual user.
import { pikkuScenario } from '#pikku/scenarios'

export const dispatchWork = pikkuScenario({
  title: 'Dispatcher puts work on a van',
  func: async (
    _services: any,
    _input: any,
    { scenario, virtualUsers }: any
  ) => {
    const { dana, theo: technician } = virtualUsers
    const job = await scenario.do(
      'Dana raises a job',
      'raiseJob',
      { title: 'Leak' },
      { virtualUser: dana }
    )
    await scenario.do(
      'Theo closes the job',
      'closeJob',
      { jobId: job.jobId },
      { virtualUser: technician }
    )
    await scenario.do('Anyone reads the job', 'getJob', { jobId: job.jobId })
  },
})
