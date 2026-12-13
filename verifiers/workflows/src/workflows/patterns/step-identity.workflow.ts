import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const stepIdentityWorkflow = pikkuWorkflowFunc<
  { items: { label: string; id: string }[] },
  { processed: string[] }
>({
  auth: false,
  func: async (_services, data, { workflow }) => {
    const processed: string[] = []
    for (const item of data.items) {
      const result = await workflow.do(
        `Process ${item.label}`,
        'processItem',
        { itemId: item.id },
        { compensate: false }
      )
      processed.push(result.itemId)
    }
    return { processed }
  },
})
