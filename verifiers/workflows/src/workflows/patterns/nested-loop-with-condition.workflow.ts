/**
 * Nested loop with conditional break workflow
 */

import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const nestedLoopWithConditionWorkflow = pikkuWorkflowFunc<
  { userIds: string[]; maxComments: number },
  { usersProcessed: number; totalComments: number }
>({
  auth: false,
  title: 'Nested Loop With Condition',
  tags: ['patterns'],
  func: async (_services, data, { workflow }) => {
    let usersProcessed = 0
    let totalComments = 0
    let limitReached = false
    let tasks
    let comments

    // Outer loop: users (skipped once the comment limit is reached)
    for (const userId of data.userIds) {
      if (!limitReached) {
        await workflow.do(`Get user ${userId}`, 'userGet', {
          userId,
        })

        // Get user's tasks
        tasks = await workflow.do(`Get tasks for ${userId}`, 'taskList', {
          limit: 5,
        })

        // Inner loop: tasks (skipped once the comment limit is reached)
        for (const task of tasks.tasks) {
          if (!limitReached) {
            // Innermost: get comments
            comments = await workflow.do(
              `Get comments for ${task.id}`,
              'taskCommentList',
              {
                taskId: task.id,
              }
            )

            totalComments += comments.comments.length

            if (totalComments >= data.maxComments) {
              limitReached = true
            }
          }
        }

        usersProcessed++
      }
    }

    return { usersProcessed, totalComments }
  },
})
