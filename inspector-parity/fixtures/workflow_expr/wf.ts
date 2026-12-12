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

export const nestedIfContinues = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.agents) {
      await workflow.do('Collect agents', 'emailSend', { to: 'agents' })
      if (data.scaffold) {
        await workflow.do('Scaffold agent', 'emailSend', { to: 'scaffold' })
      }
    }
    if (data.scorers) {
      await workflow.do('Collect scorers', 'emailSend', { to: 'scorers' })
    }
    return await workflow.do('Finish nested', 'emailSend', { to: 'finish' })
  }
)

export const ifInElseContinues = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.agents) {
      await workflow.do('Agents path', 'emailSend', { to: 'agents' })
    } else {
      await workflow.do('Other path', 'emailSend', { to: 'other' })
      if (data.scaffold) {
        await workflow.do('Else scaffold', 'emailSend', { to: 'scaffold' })
      } else {
        await workflow.do('Else no scaffold', 'emailSend', { to: 'none' })
      }
    }
    return await workflow.do('Finish else', 'emailSend', { to: 'finish' })
  }
)

export const switchInIfContinues = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.agents) {
      await workflow.do('Pick kind', 'emailSend', { to: 'pick' })
      switch (data.kind) {
        case 'a':
          await workflow.do('Kind A', 'emailSend', { to: 'a' })
          break
        case 'b':
          await workflow.do('Kind B', 'emailSend', { to: 'b' })
          break
        default:
          await workflow.do('Kind other', 'emailSend', { to: 'other' })
      }
    }
    return await workflow.do('Finish switch', 'emailSend', { to: 'finish' })
  }
)

export const tryInIfContinues = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.agents) {
      await workflow.do('Before try', 'emailSend', { to: 'before' })
      try {
        await workflow.do('Risky call', 'emailSend', { to: 'risky' })
      } catch (e) {
        await workflow.do('Recover call', 'emailSend', { to: 'recover' })
      }
    }
    return await workflow.do('Finish try', 'emailSend', { to: 'finish' })
  }
)

export const tryThenStep = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    try {
      await workflow.do('Charge once', 'emailSend', { to: 'charge' })
    } catch (e) {
      await workflow.do('Report once', 'emailSend', { to: 'report' })
    }
    await workflow.do('After try', 'emailSend', { to: 'after' })
    await workflow.do('Last step', 'emailSend', { to: 'last' })
  }
)

export const deepNestedIf = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.a) {
      if (data.b) {
        if (data.c) {
          await workflow.do('Innermost', 'emailSend', { to: 'deep' })
        }
      }
    }
    return await workflow.do('Finish deep', 'emailSend', { to: 'finish' })
  }
)

export const emptyIfArm = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.a) {
    } else {
      await workflow.do('Else X', 'emailSend', { to: 'else' })
    }
    return await workflow.do('After empty', 'emailSend', { to: 'after' })
  }
)

export const emptyElseIfArm = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.a) {
      await workflow.do('Arm A', 'emailSend', { to: 'a' })
    } else if (data.b) {
    } else {
      await workflow.do('Arm C', 'emailSend', { to: 'c' })
    }
    return await workflow.do('After else-if', 'emailSend', { to: 'after' })
  }
)

export const switchBreakOnly = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    switch (data.k) {
      case 'a':
        break
      case 'b':
      case 'c':
        await workflow.do('B or C', 'emailSend', { to: 'bc' })
        break
      case 'd':
      case 'e':
        break
      default:
        await workflow.do('Other kind', 'emailSend', { to: 'other' })
    }
    return await workflow.do('After switch', 'emailSend', { to: 'after' })
  }
)

export const stepAssignedInBranch = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let probe: any = false
    if (data.go) {
      probe = await workflow.do('Probe', 'orderGet', { orderId: 'o9' })
    }
    return await workflow.do('Use probe', 'emailSend', { to: probe })
  }
)

export const stepResultReassigned = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let total: any = 0
    if (data.go) {
      total = await workflow.do('Get total', 'orderGet', { orderId: 'o9' })
      total = total.total + 1
    }
    total = total + 1
    return await workflow.do('Use total', 'emailSend', { to: total })
  }
)

export const stepAssignedInLoop = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let last: any = null
    for (const id of data.ids) {
      last = await workflow.do('Per id', 'emailSend', { to: id })
    }
    return await workflow.do('After loop', 'emailSend', { to: last })
  }
)

export const lateDefaultAfterBlockStep = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.go) {
      const y = await workflow.do('a', 'emailSend', { to: 'a' })
      await workflow.do('b', 'emailSend', { to: y })
    }
    let y: any = 0
    await workflow.do('c', 'emailSend', { to: y })
  }
)

export const lateDefaultAfterBlockLiteral = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.go) {
      const y = 1
      await workflow.do('b', 'emailSend', { to: y })
    }
    let y: any = 0
    await workflow.do('c', 'emailSend', { to: y })
  }
)

export const nestedDefaultBranch = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.on) {
      let x: any = 0
      if (data.go) {
        x = await workflow.do('a', 'emailSend', { to: 'a' })
      }
      await workflow.do('use', 'emailSend', { to: x })
    }
  }
)

export const noInitLiteralThenBranchStep = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x: any
    x = 5
    if (data.go) {
      x = await workflow.do('a', 'emailSend', { to: 'a' })
    }
    await workflow.do('use', 'emailSend', { to: x })
  }
)

export const noInitLoopCarry = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x: any
    for (const id of data.ids) {
      await workflow.do(`use ${id}`, 'emailSend', { to: x })
      x = await workflow.do(`get ${id}`, 'emailSend', { to: id })
    }
  }
)

export const compoundOnStep = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x = await workflow.do('a', 'count', {})
    x += 1
    await workflow.do('use', 'emailSend', { to: x })
  }
)

export const incrementOnStep = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x = await workflow.do('a', 'count', {})
    x++
    await workflow.do('use', 'emailSend', { to: x })
  }
)

export const lambdaParamShadow = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x: any = 0
    await workflow.do('use', 'emailSend', { to: data.ids.map((x: any) => x) })
    await workflow.do('use2', 'emailSend', { to: x })
  }
)

export const nestedLiteralOverLaterDefault = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const id of data.ids) {
      let seen = 0
      if (data.go) {
        seen = await workflow.do(`get ${id}`, 'emailSend', { to: id })
      }
      await workflow.do(`use ${id}`, 'emailSend', { to: seen })
    }
  }
)
