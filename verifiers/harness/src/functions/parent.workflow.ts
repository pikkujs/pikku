import { pikkuWorkflowFunc } from '#pikku/workflow'

export const verifierCapture = pikkuWorkflowFunc<{ site: string }, void>({
  auth: false,
  queue: { batchSize: 2 },
  func: async (_services, _data, { workflow }) => {
    const result = await workflow.do(
      'Run the harness',
      'verifierHarnessRun',
      undefined
    )
    return result
  },
})
