import { pikkuFunc } from '#pikku/addon/function'
import { isoDate } from '../lib/iso-date.js'

export const clearWorkflowRuns = pikkuFunc<
  { workflowName: string; olderThan: string; keepFailed?: boolean },
  { deleted: number }
>({
  title: 'Clear Workflow Runs',
  description:
    'Deletes the finished runs of one workflow started before `olderThan` (ISO 8601), with their steps and step history. Running, suspended and compensating runs are never deleted. `keepFailed` also keeps failed and compensation_failed runs. Returns how many runs were deleted.',
  tags: ['admin:workflows'],
  expose: true,
  scopes: ['admin:workflows:manage'],
  func: async ({ workflowRunService }, input) => {
    const deleted = await workflowRunService.clearRuns({
      workflowName: input.workflowName,
      olderThan: isoDate(input.olderThan, 'olderThan'),
      keepFailed: input.keepFailed,
    })
    return { deleted }
  },
})
