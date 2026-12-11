/**
 * Urgent alert workflow with parallel escalation
 */

import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const urgentAlertWorkflow = pikkuWorkflowFunc<
  { alertTitle: string; alertMessage: string; oncallUserIds: string[] },
  { notifiedCount: number }
>({
  auth: false,
  title: 'Urgent Alert',
  tags: ['notification'],
  func: async (_services, data, { workflow }) => {
    // Notify all on-call users simultaneously, one channel at a time
    await Promise.all(
      data.oncallUserIds.map((userId) =>
        workflow.do(`Email ${userId}`, 'notifyEmail', {
          userId,
          subject: `[URGENT] ${data.alertTitle}`,
          body: data.alertMessage,
        })
      )
    )
    await Promise.all(
      data.oncallUserIds.map((userId) =>
        workflow.do(`SMS ${userId}`, 'notifySMS', {
          userId,
          message: `URGENT: ${data.alertTitle}`,
        })
      )
    )
    await Promise.all(
      data.oncallUserIds.map((userId) =>
        workflow.do(`Push ${userId}`, 'notifyPush', {
          userId,
          title: `URGENT: ${data.alertTitle}`,
          body: data.alertMessage,
        })
      )
    )

    // Notify ops channel
    await workflow.do('Notify ops', 'notifySlack', {
      channel: '#ops-alerts',
      message: `🚨 URGENT: ${data.alertTitle} - ${data.oncallUserIds.length} on-call notified`,
    })

    return {
      notifiedCount: data.oncallUserIds.length,
    }
  },
})
