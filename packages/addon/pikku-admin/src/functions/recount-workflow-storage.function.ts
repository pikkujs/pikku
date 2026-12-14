import { pikkuFunc } from '#pikku/addon/function'

export const recountWorkflowStorage = pikkuFunc<
  { workflowName?: string } | null,
  { workflows: number }
>({
  title: 'Recount Workflow Storage',
  description:
    "Measures what every stored run (of one workflow, or all of them) takes up and resets the storage counters to it, so `getWorkflowSummary`'s `storage` covers runs written before the counters existed. A one-off: it reads every run it recounts. Returns how many workflows were measured.",
  tags: ['admin:workflows'],
  expose: true,
  scopes: ['admin:workflows:manage'],
  func: async ({ workflowRunService }, input) => {
    return await workflowRunService.recountStorage({
      workflowName: input?.workflowName,
    })
  },
})
