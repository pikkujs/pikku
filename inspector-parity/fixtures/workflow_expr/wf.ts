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

export const siblingConstThenLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.go) {
      const y = await workflow.do('a', 'emailSend', { to: 'a' })
      await workflow.do('ua', 'emailSend', { to: y })
    } else {
      let y = await workflow.do('b', 'emailSend', { to: 'b' })
      await workflow.do('ub', 'emailSend', { to: y })
    }
  }
)

export const siblingLetThenConst = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.go) {
      let y = await workflow.do('a', 'emailSend', { to: 'a' })
      if (data.on) {
        y = await workflow.do('a2', 'emailSend', { to: 'a2' })
      }
      await workflow.do('ua', 'emailSend', { to: y })
    } else {
      const y = await workflow.do('b', 'emailSend', { to: 'b' })
      await workflow.do('ub', 'emailSend', { to: y })
    }
  }
)

export const siblingLoops = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const id of data.ids) {
      const y = await workflow.do(`a ${id}`, 'emailSend', { to: id })
      await workflow.do(`ua ${id}`, 'emailSend', { to: y })
    }
    for (const id of data.ids) {
      let y = await workflow.do(`b ${id}`, 'emailSend', { to: id })
      await workflow.do(`ub ${id}`, 'emailSend', { to: y })
    }
  }
)

export const siblingLetLiteralThenConstStep = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.go) {
      const y = await workflow.do('a', 'emailSend', { to: 'a' })
      await workflow.do('ua', 'emailSend', { to: y })
    }
    if (data.on) {
      let y: any = 0
      if (data.go) {
        y = await workflow.do('b', 'emailSend', { to: 'b' })
      }
      await workflow.do('ub', 'emailSend', { to: y })
    }
  }
)

export const loopNoInitReset = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const id of data.ids) {
      let x: any
      if (id === 'a') {
        x = await workflow.do(`get ${id}`, 'emailSend', { to: id })
      }
      await workflow.do(`use ${id}`, 'emailSend', { to: x })
    }
  }
)

export const loopLiteralReset = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const id of data.ids) {
      let x: any = 0
      if (id === 'a') {
        x = await workflow.do(`get ${id}`, 'emailSend', { to: id })
      }
      await workflow.do(`use ${id}`, 'emailSend', { to: x })
    }
  }
)

export const loopLetStepCondReassign = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const id of data.ids) {
      let x = await workflow.do(`get ${id}`, 'emailSend', { to: id })
      if (id === 'a') {
        x = await workflow.do(`re ${id}`, 'emailSend', { to: 'zz' })
      }
      await workflow.do(`use ${id}`, 'emailSend', { to: x })
    }
  }
)

export const nestedShadowLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x = await workflow.do('A', 'emailSend', { to: 'A' })
    if (data.go) {
      let x = await workflow.do('B', 'emailSend', { to: 'B' })
      x = await workflow.do('B2', 'emailSend', { to: x })
      await workflow.do('uin', 'emailSend', { to: x })
    }
    await workflow.do('uout', 'emailSend', { to: x })
  }
)

export const nestedShadowLambda = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let y: any = 0
    if (data.go) {
      let y = await workflow.do('B', 'emailSend', { to: 'B' })
      await workflow.do('u', 'emailSend', { to: data.ids.map((i: any) => [i, y]) })
    }
    await workflow.do('u2', 'emailSend', { to: data.ids.map((i: any) => [i, y]) })
  }
)

export const tryCatchTwice = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    try {
      await workflow.do('t1', 'fail', {})
    } catch (e) {
      await workflow.do('c1', 'emailSend', { to: String(e) })
    }
    try {
      await workflow.do('t2', 'fail', {})
    } catch (e) {
      await workflow.do('c2', 'emailSend', { to: String(e) })
    }
  }
)

export const tryCatchLetInside = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let r: any = 'init'
    try {
      r = await workflow.do('t1', 'emailSend', { to: 't1' })
      await workflow.do('t2', 'fail', {})
    } catch (e) {
      let r = await workflow.do('c1', 'emailSend', { to: 'c' })
      await workflow.do('cu', 'emailSend', { to: r })
    }
    await workflow.do('u', 'emailSend', { to: r })
  }
)

export const switchArmsNoBlock = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let y: any = 0
    switch (data.go) {
      case true:
        y = await workflow.do('a', 'emailSend', { to: 'a' })
        break
      default:
        y = 5
    }
    await workflow.do('u', 'emailSend', { to: y })
  }
)

export const fanoutReadsOuterLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x = await workflow.do('A', 'emailSend', { to: 'A' })
    if (data.go) {
      x = await workflow.do('B', 'emailSend', { to: 'B' })
    }
    await Promise.all(
      data.ids.map(async (id: any) => {
        await workflow.do(`f ${id}`, 'emailSend', { to: [id, x] })
      })
    )
  }
)

export const fanoutIntoLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let rs = await Promise.all(
      data.ids.map(async (id: any) => {
        const r = await workflow.do(`f ${id}`, 'emailSend', { to: id })
        return r.id
      })
    )
    await workflow.do('u', 'emailSend', { to: rs })
  }
)

export const groupIntoLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let rs = await Promise.all([
      workflow.do('a', 'emailSend', { to: 'a' }),
      workflow.do('b', 'emailSend', { to: 'b' }),
    ])
    await workflow.do('u', 'emailSend', { to: rs })
  }
)

export const groupDestructLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let [a, b] = await Promise.all([
      workflow.do('a', 'emailSend', { to: 'a' }),
      workflow.do('b', 'emailSend', { to: 'b' }),
    ])
    if (data.go) {
      a = await workflow.do('a2', 'emailSend', { to: 'a2' })
    }
    await workflow.do('u', 'emailSend', { to: [a, b] })
  }
)

export const letReturn = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let r = await workflow.do('a', 'emailSend', { to: 'a' })
    await workflow.sleep('s', '1h')
    if (data.go) {
      r = await workflow.do('b', 'emailSend', { to: 'b' })
    }
    return r
  }
)

export const letUsedBeforeAssignLoop = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let acc: any
    for (const id of data.ids) {
      let cur: any = acc
      acc = await workflow.do(`get ${id}`, 'emailSend', { to: [id, cur] })
    }
    await workflow.do('u', 'emailSend', { to: acc })
  }
)

export const filterThenLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const kept = data.ids.filter((i: any) => i !== 'a')
    let n = await workflow.do('a', 'count', {})
    n = n + kept.length
    await workflow.do('u', 'emailSend', { to: n })
  }
)

export const filterSiblingLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.go) {
      const k = data.ids.filter((i: any) => i !== 'a')
      await workflow.do('ua', 'emailSend', { to: k })
    } else {
      let k = await workflow.do('b', 'emailSend', { to: 'b' })
      await workflow.do('ub', 'emailSend', { to: k })
    }
  }
)

export const catchShadowsLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let e: any = await workflow.do('a', 'emailSend', { to: 'a' })
    try {
      await workflow.do('t', 'fail', {})
    } catch (e) {
      await workflow.do('c', 'emailSend', { to: 'x' })
    }
    await workflow.do('u', 'emailSend', { to: e })
  }
)

export const siblingConstLetElseIf = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const id of data.ids) {
      if (id === 'a') {
        const res = await workflow.do(`a ${id}`, 'emailSend', { to: id })
        await workflow.do(`ua ${id}`, 'emailSend', { to: res })
      } else {
        let res = await workflow.do(`b ${id}`, 'emailSend', { to: id })
        await workflow.do(`ub ${id}`, 'emailSend', { to: res })
      }
    }
  }
)

export const lateDefaultAfterLoop = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const id of data.ids) {
      const y = await workflow.do(`a ${id}`, 'emailSend', { to: id })
      await workflow.do(`b ${id}`, 'emailSend', { to: y })
    }
    let y: any = 0
    await workflow.do('c', 'emailSend', { to: y })
  }
)

export const defaultedLoopCarry = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x: any = 0
    for (const id of data.ids) {
      await workflow.do(`use ${id}`, 'emailSend', { to: x })
      x = await workflow.do(`get ${id}`, 'emailSend', { to: id })
    }
    return { x }
  }
)

export const defaultedReturn = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x: any = 0
    if (data.go) {
      x = await workflow.do('a', 'emailSend', { to: 'a' })
    }
    return x
  }
)

export const defaultedFilterReassign = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let x: any = 0
    const r = await workflow.do('a', 'emailSend', { to: 'a' })
    x = r
    if (data.go) {
      x = await workflow.do('b', 'emailSend', { to: 'b' })
    }
    await workflow.do('use', 'emailSend', { to: x })
  }
)

export const destructureInput = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const {
      orderId,
      customer: { id: customerId, tier },
      reason: why,
      recipients,
    } = data
    const label = `${orderId}/${customerId}`
    if (tier === 'gold' && why) {
      await workflow.do('Gold', 'emailSend', { to: customerId, body: why })
    }
    const sent = await Promise.all(
      recipients.map(async (to: string) => {
        const r = await workflow.do(`Notify ${to}`, 'emailSend', {
          to: `${to}:${orderId}`,
        })
        return r.id
      })
    )
    return {
      label,
      tier,
      tags: recipients.map((r: string) => r + orderId),
      sent,
    }
  }
)

export const destructureStep = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const { id, total, items } = await workflow.do('Get order', 'orderGet', {
      orderId: data.orderId,
    })
    const cheap = items.filter((i: any) => i.price * 20 < total)
    let refund = 0
    for (const item of items) {
      const { id: mailId } = await workflow.do(
        `Mail ${item.productId}`,
        'emailSend',
        { to: item.productId + id }
      )
      refund += item.price
      await workflow.do(`Log ${item.productId}`, 'emailSend', {
        to: mailId,
        body: refund,
      })
    }
    return { id, refund, cheap: cheap.length, first: items[0].productId }
  }
)

export const destructureShadowing = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const { kind } = data
    if (data.go) {
      const { id: kind } = await workflow.do('Inner', 'orderGet', {
        orderId: data.kind,
      })
      await workflow.do('Use inner', 'emailSend', { to: kind })
    } else {
      const kind = await workflow.do('Other', 'emailSend', { to: 'other' })
      await workflow.do('Use other', 'emailSend', { to: kind })
    }
    for (const kind of data.ids) {
      await workflow.do(`Loop ${kind}`, 'emailSend', { to: kind })
    }
    try {
      const { total: kind } = await workflow.do('Try', 'orderGet', {
        orderId: 't',
      })
      await workflow.do('Use try', 'emailSend', { to: kind })
    } catch (kind) {
      await workflow.do('Use catch', 'emailSend', { to: String(kind) })
    }
    switch (kind) {
      case 'a':
        const { items } = await workflow.do('Case a', 'orderGet', {
          orderId: kind,
        })
        await workflow.do('Use case a', 'emailSend', { to: items.length })
        break
      default:
        await workflow.do('Default', 'emailSend', { to: kind })
    }
    return {
      kind,
      mapped: data.ids.map((kind: string) => kind + '!'),
      outer: data.ids.map((i: string) => i + kind),
    }
  }
)

export const destructureParam = pikkuWorkflowFunc(
  async ({}: any, { orderId, notify: { to } }: any, { workflow }: any) => {
    const { total } = await workflow.do('Get', 'orderGet', { orderId })
    if (total > 100) {
      await workflow.do('Big', 'emailSend', { to, body: `${orderId} ${total}` })
    }
    return { orderId, total }
  }
)

export const runIdAndName = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const tag = `${workflow.name}:${workflow.runId}`
    if (workflow.runId.startsWith('run')) {
      await workflow.do('Tagged', 'emailSend', {
        to: data.to,
        body: tag,
        short: workflow.runId.slice(0, 3),
      })
    }
    return { runId: workflow.runId, name: workflow.name, tag }
  }
)

export const destructureThrowsFirst = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const {
      customer: { id },
    } = data
    await workflow.do('After input', 'emailSend', { to: 'a' })
    const { x } = await workflow.do('Maybe nothing', 'maybeNothing', {
      kind: data.kind,
    })
    await workflow.do('After step', 'emailSend', { to: 'b' })
    return { id, x }
  }
)

const RETRIES = 2
const DELAY = '5s'

export const inputReplaced = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('Before', 'emailSend', { to: data.orderId })
    ;(data = await workflow.do('Replace', 'orderGet', { orderId: data.orderId }))
    let current = data
    if (current.total > 100) {
      current = await workflow.do('Recount', 'count', {})
    }
    return { total: data.total, current }
  }
)

export const sleepAndOptionsFromValues = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const wait = `${data.coolOff}s`
    let pause = '1s'
    if (data.late) {
      pause = '2s'
    }
    await workflow.sleep('Cool off', `${data.coolOff}`)
    await workflow.sleep('Wait', wait)
    await workflow.sleep('Pause', pause)
    await workflow.sleep('Fixed', DELAY)
    await workflow.do(
      'Notify',
      'emailSend',
      { to: data.orderId },
      { retries: RETRIES, retryDelay: DELAY, compensate: false }
    )
    return { wait, pause }
  }
)
