declare const pikkuWorkflowFunc: any

export const partialCancellation = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const order = await workflow.do('Get order', 'orderGet', {
      orderId: data.orderId,
    })
    const cancelledItems = order.items.filter((item: any) =>
      data.itemsToCancel.includes(item.productId)
    )
    const itemsCancelled: string[] = []
    let refundAmount = 0
    let attempts = 0
    const tax = order.total * 0.2
    const summary = { id: data.orderId, tax }
    for (const item of cancelledItems) {
      refundAmount += item.price * item.quantity
      itemsCancelled.push(item.productId)
      attempts++
      if (item.restock) {
        await workflow.do(`Release ${item.productId}`, 'inventoryRelease', {
          reservationId: `res-${data.orderId}-${item.productId}`,
        })
      } else {
        summary.id = item.productId
      }
      for (const unit of item.units) {
        refundAmount -= unit.fee
      }
    }
    if (refundAmount > 0) {
      await workflow.do('Process partial refund', 'paymentRefund', {
        paymentId: `payment-${data.orderId}`,
        amount: refundAmount,
        reason: data.reason,
        net: refundAmount - tax,
      })
    }
    if (data.late) {
      throw new Error(`timed out after ${attempts}`)
    }
    await workflow.sleep('Cool off', data.coolOff)
    const notified = await Promise.all(
      data.recipients.map(async (to: string) => {
        const sent = await workflow.do(`Notify ${to}`, 'emailSend', { to })
        itemsCancelled.push(sent.id)
        return sent.id
      })
    )
    return {
      refundAmount,
      itemsCancelled,
      notified,
      done: refundAmount > 0 && data.notify,
    }
  }
)
