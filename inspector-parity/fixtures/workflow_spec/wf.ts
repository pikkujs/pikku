declare const pikkuWorkflowFunc: any
declare const pikkuWorkflowComplexFunc: any
declare const pikkuHarnessWorkflowFunc: any
declare class WorkflowCancelledException {
  constructor(reason: string)
}
declare function helper(x?: any): any
export const Decision: any = {}
declare const RATE: number
declare class Thing {
  constructor(m: string)
}
const POLL = 'p'
const LABELS = { a: 'x', b: ['y', 1, null, true] }
let counter = 1
const computed = Math.max(1, 2)
const MAX = 10

export const okEverything = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let total = 0
    let names: string[] = []
    let cfg = { a: { b: 1 } }
    const first = await workflow.do('first', 'rpcFirst', {
      id: data.id,
      label: LABELS.a,
      poll: POLL,
      max: MAX,
    })
    total = first.count + 1
    total += 2
    total -= 1
    total++
    names.push(first.name)
    cfg.a.b = total
    const ids = data.items.map((i: any) => i.id)
    const live = data.items.filter((i: any) => i.active && !i.gone)
    const any1 = data.items.some((i: any) => i.ok)
    const all1 = data.items.every((i: any) => i.ok)
    const found = data.items.find((i: any) => i.id === first.id)
    const label = `${first.name.trim().toLowerCase()}-${String(total)}-${Number(data.n)}`
    const keys = Object.keys(data.map)
    const rounded = Math.round(Math.min(Math.max(total, 1), 5) / 2)
    const flag = data.kind === 'a' || (data.kind !== 'b' && total >= 3)
    const fallback = data.x ?? 'none'
    const merged = { ...first, extra: [...names, 'z'], label }
    if (data.vip && first.ok) {
      await workflow.do('vip', 'rpcVip', {
        rounded,
        fallback,
        merged,
        keys,
        ids,
        live,
        any1,
        all1,
        found,
        flag,
      })
    } else if (data.other) {
      await workflow.sleep('nap', '1h')
    } else {
      await workflow.suspend('wait')
    }
    switch (data.kind) {
      case 'a':
        await workflow.do('sa', 'rpcA', {})
        break
      case 1:
        total = 1
        break
      default:
        await workflow.do('sd', 'rpcD', {})
    }
    for (const item of data.items) {
      await workflow.do('seq', 'rpcSeq', { item, n: item.n + 1 })
    }
    const [a, b] = await Promise.all([
      workflow.do('a', 'ra', data),
      workflow.do('b', 'rb', data),
    ])
    await Promise.all(
      data.items.map(async (it: any) => {
        await workflow.do('par', 'rpcPar', { id: it.id })
      })
    )
    const gate = await workflow.approval('ok?', {
      approvers: 'admin',
      schema: Decision,
    })
    await workflow.milestone('done')
    return { total, a, b, gate, undef: undefined }
  }
)

export const rejUnknownName = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { amount: refundAmount })
  }
)
export const rejNonLiteralConst = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { amount: computed })
  }
)
export const rejModuleLet = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { n: counter })
  }
)
export const rejHelperCall = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const x = helper(data.id)
    await workflow.do('a', 'rpcA', { x })
  }
)
export const rejJsonParse = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { body: JSON.parse(data.text) })
  }
)
export const rejMethod = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { s: data.name.padStart(3) })
  }
)
export const rejNew = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const s = new Set(data.ids)
    await workflow.do('a', 'rpcA', { s })
  }
)
export const rejExpressionStatement = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    console.log(data.id)
    await workflow.do('a', 'rpcA', {})
  }
)
export const rejBreakInLoop = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const i of data.items) {
      if (i.stop) {
        break
      }
      await workflow.do('a', 'rpcA', i)
    }
  }
)
export const rejContinueBare = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for (const i of data.items) continue
  }
)
export const rejBreakMidCase = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    switch (data.kind) {
      case 'a':
        break
        await workflow.do('a', 'rpcA', {})
    }
  }
)
export const rejCaseNotLiteral = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    switch (data.kind) {
      case data.other:
        await workflow.do('a', 'rpcA', {})
        break
    }
  }
)
export const rejCaseTry = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    switch (data.kind) {
      case 'a':
        try {
          await workflow.do('a', 'rpcA', {})
        } finally {
        }
        break
    }
  }
)
export const rejFunctionDeclaration = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    switch (data.kind) {
      case 'a':
        function inner() {
          return 1
        }
        break
    }
  }
)
export const rejForAwait = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    for await (const i of data.stream) {
      await workflow.do('a', 'rpcA', i)
    }
  }
)
export const rejForOfExisting = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let i: any
    for (i of data.items) {
      await workflow.do('a', 'rpcA', {})
    }
  }
)
export const rejTypeof = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { t: typeof data.x })
  }
)
export const rejIn = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { has: 'k' in data.o })
  }
)
export const rejInstanceof = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { is: data.o instanceof Array })
  }
)
export const rejDelete = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let o = { a: 1 }
    await workflow.do('a', 'rpcA', { d: delete o.a })
  }
)
export const rejVoid = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { v: void 0 })
  }
)
export const rejBitwise = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { b: data.a | data.b, c: ~data.a })
  }
)
export const rejPower = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { p: data.a ** 2 })
  }
)
export const rejAssignOp = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let n = 1
    n *= 2
    await workflow.do('a', 'rpcA', { n })
  }
)
export const rejIncrementInExpression = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let n = 1
    await workflow.do('a', 'rpcA', { n: n++ })
  }
)
export const rejAssignmentInExpression = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let n = 1
    await workflow.do('a', 'rpcA', { n: (n = 2) })
  }
)
export const rejElementAssignment = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    let arr = [1, 2]
    arr[0] = 5
    await workflow.do('a', 'rpcA', { arr })
  }
)
export const rejUndeclaredAssignment = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    ghost = 5
    await workflow.do('a', 'rpcA', {})
  }
)
export const rejRegex = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { r: /ab+c/ })
  }
)
export const rejTaggedTemplate = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { t: data.tag`x${data.y}` })
  }
)
export const rejComputedKey = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { [data.k]: 1 })
  }
)
export const rejObjectMethod = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', {
      f() {
        return 1
      },
    })
  }
)
export const rejServices = pikkuWorkflowFunc(
  async ({ logger }: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', {})
  }
)
export const rejBlockArrow = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const ids = data.items.map((i: any) => {
      const x = i.id
      return x
    })
    await workflow.do('a', 'rpcA', { ids })
  }
)
export const rejFunctionValue = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const f = (x: any) => x
    await workflow.do('a', 'rpcA', { f })
  }
)
export const rejUnknownWorkflowMethod = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.poll('a', {})
  }
)
export const rejStepInExpression = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    const id = (await workflow.do('a', 'rpcA', {})).id
    await workflow.do('b', 'rpcB', { id })
  }
)
export const rejPromiseAllOther = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await Promise.all(data.promises)
  }
)
export const rejMathValue = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'rpcA', { f: Math.PI })
  }
)
export const rejThrowPlain = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.bad) {
      throw new Thing('x')
    }
  }
)
export const okThrowError = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    if (data.bad) {
      throw new WorkflowCancelledException('stop')
    }
    await workflow.do('a', 'rpcA', {})
  }
)
export const removedComplex = pikkuWorkflowComplexFunc(
  async ({ logger }: any, data: any, { workflow }: any) => {
    await workflow.do('inline', async () => helper(typeof data.x), {
      description: 'x',
    })
  }
)
export const harnessRun = pikkuHarnessWorkflowFunc({
  harness: 'build',
  title: 'Build',
  auth: false,
})
export const harnessRunWithoutHarness = pikkuHarnessWorkflowFunc({
  title: 'Build',
})
export const surplusSleepArgument = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await workflow.sleep('Pause', '1s', data.ignored)
  }
)
export const unusedDefaultInFanout = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    await Promise.all(
      data.items.map((item = 'missing') => workflow.do('Send', 'send', item))
    )
  }
)
export const cancelledWithReason = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    throw new WorkflowCancelledException(workflow.runId, data.reason)
  }
)
export const ignoredWireDefault = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow, extra = helper() }: any) => {
    await workflow.do('Send', 'send', data)
  }
)
export const asyncPredicate = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    return data.items.filter(async (item: any) => false)
  }
)
export const typedFunctionMember = pikkuWorkflowFunc(
  async ({}: any, data: { fn: () => void }, { workflow }: any) => {
    return data.fn.bind
  }
)
export const untypedMember = pikkuWorkflowFunc(
  async ({}: any, data: any, { workflow }: any) => {
    return data.items.map
  }
)
