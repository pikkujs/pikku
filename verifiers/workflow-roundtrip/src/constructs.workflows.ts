import { pikkuWorkflowFunc, WorkflowCancelledException } from './stub.js'
import { Decision, Escalation } from './schemas.js'

const QUEUES = ['a', 'b', 'c']
const LIMITS = { small: 10, large: 100 }

export const nestedIfContinues = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.agents) {
      if (data.vip) {
        await workflow.do('Vip agent', 'agentVip', { id: data.id })
      } else {
        await workflow.do('Plain agent', 'agentPlain', { id: data.id })
      }
    }
    await workflow.do('After', 'after', {})
  },
})

export const stepAfterTry = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    try {
      await workflow.do('Charge', 'charge', { amount: data.amount })
    } catch (e) {
      await workflow.do('Report', 'report', { reason: e.message })
    }
    await workflow.do('Confirm', 'confirm', {})
    await workflow.do('Archive', 'archive', {})
  },
})

export const tryWithoutBinding = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    try {
      await workflow.do('Risky', 'risky', {})
    } catch {}
    try {
    } catch (error) {
      await workflow.do('Never', 'never', {
        status: error.status,
        code: error.code,
      })
    }
    return { done: true }
  },
})

export const emptyArms = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.skip) {
    } else if (data.partial) {
      await workflow.do('Partial', 'partial', {})
    } else {
      await workflow.do('Full', 'full', {})
    }
    if (data.again) {
    }
    await workflow.do('Done', 'done', {})
  },
})

export const elseIfChain = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.tier === 'gold') {
      await workflow.do('Gold', 'gold', {})
    } else if (data.tier === 'silver') {
      await workflow.do('Silver', 'silver', {})
    } else if (data.tier === 'bronze') {
      await workflow.do('Bronze', 'bronze', {})
    } else {
      if (data.trial) {
        await workflow.do('Trial', 'trial', {})
      }
    }
    return { tier: data.tier }
  },
})

export const switchShapes = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    switch (data.kind) {
      case 'a':
      case 'b':
        await workflow.do('Shared AB', 'sharedAb', {})
        break
      case 'c':
        break
      case 1:
        await workflow.do('Numeric', 'numeric', {})
        break
      case true:
        await workflow.do('Boolean', 'boolean', {})
        break
      case null:
        await workflow.do('Null', 'nullCase', {})
        return { early: true }
      case 'd':
      default:
        await workflow.do('Default and D', 'defaultAndD', {})
    }
    await workflow.do('After switch', 'afterSwitch', {})
  },
})

export const switchTrailingLabels = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    switch (data.kind) {
      case 'x':
        await workflow.do('X', 'x', {})
        break
      case 'y':
      case 'z':
    }
    await workflow.do('Tail', 'tail', {})
  },
})

export const switchInsideIf = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.route) {
      switch (data.route) {
        case 'fast':
          await workflow.do('Fast', 'fast', {})
          break
        default:
          await workflow.do('Slow', 'slow', {})
      }
    }
    await workflow.do('Finish', 'finish', {})
  },
})

export const setForms = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    let total = 0
    let label = 'start'
    let flags = [1, 2]
    let cfg = { a: { b: 1 }, list: [true, null] }
    let nothing = null
    const fixed = 5
    const first = await workflow.do('First', 'first', { id: data.id })
    total = first.count + 1
    total += 2
    total -= 1
    total++
    total--
    label = `${first.name}-${total}`
    flags.push(first.id, ...data.more)
    cfg.a.b = total
    nothing = data.x ?? 'none'
    const doubled = total * 2
    let running = doubled
    running = running + 1
    await workflow.do('Last', 'last', {
      total,
      label,
      flags,
      cfg,
      nothing,
      fixed,
      doubled,
      running,
    })
    return { total }
  },
})

export const blockScoped = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.a) {
      const local = 1
      let moving = data.n
      moving += local
      await workflow.do('Use local', 'useLocal', { local, moving })
    } else {
      const local = 2
      await workflow.do('Use other local', 'useOtherLocal', { local })
    }
    for (const item of data.items) {
      let count = 0
      count++
      await workflow.do(`Count ${item.id}`, 'count', { count })
    }
  },
})

export const hoistedVariables = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    let tier
    let receipt
    if (data.vip) {
      tier = 'vip'
      receipt = await workflow.do('Vip receipt', 'vipReceipt', {})
    } else {
      tier = 'plain'
      receipt = await workflow.do('Plain receipt', 'plainReceipt', {})
    }
    await workflow.do('Send', 'send', { tier, receipt })
    return { tier, receipt }
  },
})

export const sequentialLoops = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    let handled = 0
    for (const item of data.items) {
      const result = await workflow.do(`Process ${item.id}`, 'process', {
        id: item.id,
      })
      if (result.ok) {
        handled++
        await workflow.sleep(`Pause ${item.id}`, '10ms')
      } else {
        await workflow.do(`Retry ${item.id}`, 'retry', { id: item.id })
      }
      switch (item.kind) {
        case 'x':
          await workflow.do(`Kind x ${item.id}`, 'kindX', {})
          break
        default:
          await workflow.milestone('kind other')
      }
    }
    for (const queue of QUEUES) {
      await workflow.do(`Drain ${queue}`, 'drain', { queue })
    }
    return { handled, limit: LIMITS.small }
  },
})

export const parallelLoops = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    let sent = 0
    let ids = []
    const results = await Promise.all(
      data.users.map(async (user, index) => {
        const mail = await workflow.do(`Mail ${index}`, 'mail', {
          to: user.email,
        })
        sent += 1
        ids.push(mail.id)
        return mail.id
      })
    )
    await Promise.all(
      data.channels.map(async (channel) => {
        if (channel.kind === 'sms') {
          const delivered = await workflow.do(`Sms ${channel.id}`, 'sms', {
            to: channel.to,
          })
        } else if (channel.kind === 'email') {
          const delivered = await workflow.do(`Email ${channel.id}`, 'email', {
            to: channel.to,
          })
        } else {
          const delivered = await workflow.do(`Other ${channel.id}`, 'other', {
            to: channel.to,
          })
        }
      })
    )
    await Promise.all(
      data.jobs.map(async (job) => {
        switch (job.kind) {
          case 'a':
            await workflow.do(`Job a ${job.id}`, 'jobA', {})
            break
          case 'b':
            await workflow.do(`Job b ${job.id}`, 'jobB', {})
            break
        }
      })
    )
    return { results, sent, ids }
  },
})

export const promiseGroups = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    const [a, b, c] = await Promise.all([
      workflow.do('A', 'a', { x: data.x }),
      workflow.do('B', 'b', { x: data.x }, { retries: 2, retryDelay: '1s' }),
      workflow.do('C', 'c', data),
    ])
    await Promise.all([workflow.do('D', 'd', {}), workflow.do('E', 'e', {})])
    const both = await Promise.all([
      workflow.do('F', 'f', {}),
      workflow.do('G', 'g', {}),
    ])
    return { a, b, c, both }
  },
})

export const waiting = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    const placed = await workflow.waitFor('Wait for placement', {
      check: 'checkPlacement',
      input: { key: data.key },
      until: (r) => r.placed && r.count > 2,
      every: '5s',
      timeout: '1h',
    })
    await workflow.waitFor('Wait for flag', {
      check: 'checkFlag',
      until: (r) => r.on === true,
      every: data.interval,
      timeout: '2h',
    })
    await workflow.sleep('Short', 250)
    await workflow.sleep('Long', '2d')
    await workflow.sleep('Dynamic', data.delay)
    await workflow.suspend('wait for ops')
    await workflow.milestone('half-way')
    return { placed }
  },
})

export const approvals = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    const first = await workflow.approval('manager sign-off', {
      approvers: 'managers',
      schema: Decision,
    })
    const second = await workflow.approval('finance sign-off', {
      approvers: data.financeGroup,
      expiry: '2d',
      approverScope: 'finance',
      schema: Escalation,
    })
    await workflow.approval('final sign-off', {
      approvers: 'admins',
      expiry: 60000,
      schema: Decision,
    })
    if (first.approved && second.approved) {
      await workflow.do('Release', 'release', {})
    } else {
      throw new WorkflowCancelledException('rejected')
    }
  },
})

export const failures = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    if (data.bad) {
      throw new Error(`bad input ${data.bad}`)
    }
    if (data.cancel) {
      throw new WorkflowCancelledException()
    }
    if (data.stop) {
      throw new WorkflowCancelledException('stop it')
    }
    await workflow.do('Fine', 'fine', {})
  },
})

export const arrayHelpers = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    const live = data.items.filter((i) => i.active && !i.gone)
    const any = data.items.some((i) => i.ok)
    const all = data.items.every((i) => i.ok || i.fine)
    const ids = data.items.map((i) => i.id)
    const found = data.items.find((i) => i.id === data.target)
    const sum = data.items.reduce((acc, i) => acc + i.price, 0)
    const names = Object.keys(data.map)
    const rounded = Math.round(Math.min(Math.max(sum, 1), 5) / 2)
    await workflow.do('Report', 'report', {
      live,
      any,
      all,
      ids,
      found,
      sum,
      names,
      rounded,
    })
  },
})

export const expressions = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    const a = data.x ?? (data.y || data.z)
    const b = (data.x ?? data.y) || data.z
    const c = (data.a || data.b) && (data.c || data.d)
    const d = data.a || (data.b && data.c)
    const e = data.cond ? (data.p ? 1 : 2) : data.q ? 3 : 4
    const f = (data.cond ? 1 : 2) + 3
    const g = -data.n + +data.m - -1
    const h = -(data.n + 1)
    const i = !(data.a && data.b) || !data.c
    const j = ((data.a + data.b) * (data.c - data.d)) / (data.e % 3)
    const k = data.a - (data.b - data.c)
    const l = data.a - data.b - data.c
    const m = data.list?.[0]?.name ?? 'none'
    const n = data.items[data.index].label
    const o = data.name.trim().toLowerCase().startsWith('a')
    const p = `line one\nsecond ${data.x} and ${data.y + 1} \${literal} \`tick\` it's \\`
    const q = [
      "it's",
      'say "hi"',
      'tab\there',
      'unicode   line',
      0.5,
      1e21,
      -0.25,
      null,
      true,
      false,
    ]
    const r = {
      'quoted-key': 1,
      plain: 2,
      3: 4,
      ...data.extra,
      nested: { deep: [data.a, ...data.rest] },
    }
    const s = String(data.n) + Number(data.s) + Boolean(data.b)
    const t = data.tags.join(',').split(',').slice(1).includes('x')
    const u = data.price.toFixed(2)
    const v = data.a === undefined
    const w = data.s.length > 3 && data.t.length <= 3
    await workflow.do('Use all', 'useAll', {
      a,
      b,
      c,
      d,
      e,
      f,
      g,
      h,
      i,
      j,
      k,
      l,
      m,
      n,
      o,
      p,
      q,
      r,
      s,
      t,
      u,
      v,
      w,
    })
  },
})

export const stepOptions = pikkuWorkflowFunc({
  title: 'Step options',
  description: 'Options on steps',
  tags: ['a', 'b'],
  expose: true,
  auth: false,
  skip: 'for now',
  func: async ({}, data, { workflow }) => {
    await workflow.do('No input', 'noInput')
    await workflow.do('Null input', 'nullInput', null)
    await workflow.do('Retries', 'retries', {}, { retries: 3, retryDelay: 500 })
    await workflow.do(
      'No compensate',
      'noCompensate',
      {},
      { compensate: false }
    )
    await workflow.do('Passthrough', 'passthrough', data)
    return await workflow.do('Returned', 'returned', { id: data.id })
  },
})

export const returnForms = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    const r = await workflow.do('Make', 'make', {})
    if (data.early) {
      return r
    }
    if (data.literal) {
      return { ok: true, n: 1, s: 'x', nothing: null, missing: undefined }
    }
    return { ...r, extra: data.extra }
  },
})

export const dataNameClash = pikkuWorkflowFunc({
  func: async ({}, input, { workflow }) => {
    const data = await workflow.do('Load', 'load', { id: input.id })
    await workflow.do('Use', 'use', { value: data.value, again: input.again })
    return data
  },
})

export const moduleConstants = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    for (const queue of QUEUES) {
      await workflow.do(`Q ${queue}`, 'q', { queue, limits: LIMITS })
    }
    await workflow.do('Limit', 'limit', { max: LIMITS.large })
  },
})

export const emptyWorkflow = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {},
})

export const sleepsInTry = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    try {
      await workflow.sleep('Nap', '1s')
      if (data.fail) {
        throw new Error('failed')
      }
    } catch (error) {
      await workflow.do('Recover', 'recover', { why: error.message })
      return { recovered: true }
    }
    await workflow.do('Normal', 'normal', {})
  },
})

export const keywordKeys = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    await workflow.do('A', 'a', { null: null, true: true, false: false })
  },
})

export const destructuredReads = pikkuWorkflowFunc({
  func: async ({}, data, { workflow }) => {
    const {
      orderId,
      customer: { id: customerId, 'zip-code': zip },
      lines,
    } = data
    const { total, owner } = await workflow.do('Load', 'loadOrder', {
      orderId,
    })
    if (total > 10) {
      const { receipt } = await workflow.do('Charge', 'charge', {
        customerId,
        total,
        run: workflow.runId,
      })
      await workflow.do('Mail', 'mail', { to: owner, receipt, zip })
    }
    for (const line of lines) {
      const { sku } = await workflow.do(`Line ${line.id}`, 'line', {
        id: line.id,
        orderId,
      })
      await workflow.do(`Ship ${line.id}`, 'ship', { sku, by: workflow.name })
    }
    return {
      orderId,
      ids: lines.map((l: any) => l.id + customerId),
      tag: `${workflow.name}:${workflow.runId}`,
    }
  },
})

export const destructuredParameter = pikkuWorkflowFunc({
  func: async ({}, { orderId, notify: { to } }, { workflow }) => {
    const { status } = await workflow.do('Status', 'status', { orderId })
    await workflow.do('Notify', 'notify', { to, status })
  },
})
