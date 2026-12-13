import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const wrappedWireWorkflow = pikkuWorkflowFunc<
  Record<string, never>,
  { id: string; name: string }
>({
  auth: false,
  func: async (_services, _data, { workflow }) => {
    // prettier-ignore
    return { id: (workflow).runId, name: workflow!.name }
  },
})
