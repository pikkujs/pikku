import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const dslStepNamesWorkflow = pikkuWorkflowFunc<
  { items: { label: string; value: number }[] },
  { total: number }
>({
  auth: false,
  expose: true,
  func: async (_services, data, { workflow }) => {
    let total = 0
    for (const item of data.items) {
      const result = await workflow.do(`Double ${item.label}`, 'doubleValue', {
        value: item.value,
      })
      total += result.result
    }
    return { total }
  },
})
