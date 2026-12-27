import type { WorkflowSummary } from '@pikku/core/workflow'
import { pikkuFunc } from '#pikku/addon/function'
import { belongsToAddon } from '../lib/addon-scope.js'
import type { AddonFilter } from '../lib/addon-scope.js'
import { isoDate } from '../lib/iso-date.js'

export const getWorkflowSummary = pikkuFunc<
  { since: string } & AddonFilter,
  WorkflowSummary[]
>({
  title: 'Get Workflow Summary',
  description:
    "Per workflow: runs started since `since` by status, the runs running now, when the latest run started, the steps failed runs stopped at (top 3), the running runs past three times the median completed duration, and approximate storage. Built from indexed queries and counters kept at write time, so it is cheap to poll. `storage` is absent until the store keeps a counter for the workflow; `countedSince` says when counting began, until `recountWorkflowStorage` measures what came before. With `addon`, only that add-on's workflows.",
  tags: ['admin:workflows'],
  expose: true,
  scopes: ['admin:workflows:read'],
  func: async ({ workflowRunService }, input) => {
    const summaries = await workflowRunService.getWorkflowSummary({
      since: isoDate(input.since, 'since'),
    })
    return summaries.filter((summary) =>
      belongsToAddon(summary.workflow, input.addon)
    )
  },
})
