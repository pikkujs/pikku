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

export const waitForHost = pikkuWorkflowFunc(
  async (_services, data: any, { workflow }) => {
    const placed = await workflow.waitFor('Wait for host', {
      check: 'checkBuildHostCapacity',
      input: { projectId: data.projectId },
      until: (r) => r.placed && r.free >= data.needed,
      every: '15s',
      timeout: '20m',
    })
    if (placed.timedOut) {
      throw new Error(`no host after ${placed.attempts} checks`)
    }
    for (const id of data.extraIds) {
      await workflow.waitFor(`Wait for ${id}`, {
        check: 'checkBuildHostCapacity',
        until: (r) => r.placed,
        every: 1000,
        timeout: data.limit,
      })
    }
    return { hostId: placed.result.hostId, attempts: placed.attempts }
  }
)

export const chargeWithRecovery = pikkuWorkflowFunc(
  async (_services, data: any, { workflow }) => {
    let failed: string[] = []
    for (const item of data.items) {
      try {
        await workflow.do(`Charge ${item.id}`, 'emailSend', { to: item.id })
      } catch (e) {
        await workflow.do(`Report ${item.id}`, 'emailSend', { to: item.id, body: e.message })
        failed.push(item.id)
      }
    }
    try {
      await workflow.do('Close', 'emailSend', { to: data.owner })
    } catch {
      await workflow.sleep('Back off', '1m')
    }
    return { failed }
  }
)

export const blockDeclarations = pikkuWorkflowFunc(
  async (_services, data: any, { workflow }) => {
    let total = 0
    for (const item of data.items) {
      let tries = 0
      const label = `item ${item.id}`
      const sent = await workflow.do(`Send ${item.id}`, 'emailSend', { to: item.id, body: label })
      tries += 1
      total += tries
      if (sent.ok) {
        const receipt = await workflow.do(`Receipt ${item.id}`, 'emailSend', { to: item.id })
        total += receipt.count
      } else {
        const receipt = await workflow.do(`Retry ${item.id}`, 'emailSend', { to: item.id })
        total += receipt.count
      }
    }
    try {
      const closing = await workflow.do('Close', 'emailSend', { to: data.owner })
      total += closing.count
    } catch (e) {
      const fallback = await workflow.do('Fallback', 'emailSend', { to: data.owner, body: e.message })
      total += fallback.count
    }
    return { total }
  }
)

export const parallelArms = pikkuWorkflowFunc(
  async (_services, data: any, { workflow }) => {
    let handled = 0
    await Promise.all(
      data.channels.map(async (channel: string) => {
        switch (channel) {
          case 'email':
            await workflow.do('Email', 'emailSend', { to: data.owner })
            break
          case 'sms':
            const sms = await workflow.do('SMS', 'emailSend', { to: data.owner, body: 'sms' })
            break
          default:
            break
        }
        handled += 1
      })
    )
    await Promise.all(
      data.items.map(async (item: any) => {
        if (item.big) {
          const sent = await workflow.do(`Big ${item.id}`, 'emailSend', { to: item.id })
        } else if (item.small) {
          const sent = await workflow.do(`Small ${item.id}`, 'emailSend', { to: item.id })
        }
      })
    )
    return { handled }
  }
)

export const returnsStep = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('Probe', 'probe', data)
    return await workflow.do('Confirm', 'probe', data)
  }
)
