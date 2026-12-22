/**
 * Workflows for the rule that a run with an owner needs a session store only
 * when its work needs a session. This app has no `sessionStore`.
 */
import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'
import { pikkuFunc, pikkuSessionlessFunc } from '#pikku/function'

export const sessionlessNoStoreStep = pikkuSessionlessFunc<
  { label: string },
  { label: string }
>(async (_services, data) => ({ label: data.label }))

export const sessionNeedingNoStoreStep = pikkuFunc<
  { label: string },
  { label: string }
>(async (_services, data) => ({ label: data.label }))

export const sessionlessNoStoreWorkflow = pikkuWorkflowFunc<
  { label: string },
  { first: string; second: string }
>({
  auth: false,
  func: async (_services, data, { workflow }) => {
    const first = await workflow.do('first', 'sessionlessNoStoreStep', data)
    const second = await workflow.do('second', 'sessionlessNoStoreStep', data)
    return { first: first.label, second: second.label }
  },
})

export const sessionNeedingNoStoreWorkflow = pikkuWorkflowFunc<
  { label: string },
  { label: string }
>({
  auth: false,
  func: async (_services, data, { workflow }) => {
    return await workflow.do('secured', 'sessionNeedingNoStoreStep', data)
  },
})
