declare const pikkuWorkflowFunc: any
declare const pikkuWorkflowGraph: any
declare const pikkuScenario: any
declare class WorkflowCancelledException { constructor(reason: string) }
export const EdgeDecision = { '~standard': { version: 1, vendor: 'edge', validate: (v: unknown) => ({ value: v }) } }
const LIST = ['a', 'b']
const OBJ = { x: 1, y: 'two', z: [1, 2, null, true] }
const NUM = 0x10
export const wfA = pikkuWorkflowFunc({
  title: 'A', summary: 'sum', tags: ['t1'], expose: true, skip: 'no',
  func: async ({}: any, data: any, { workflow }: any) => {
    let count = 0
    let name = 'x'
    let flag = false
    let items = [1, 2]
    let cfg = { a: 1 }
    const r1 = await workflow.do('s1', 'rpcOne', { a: data.a, list: LIST, obj: OBJ, n: NUM, lit: 'z', arr: [data.q, 3], nested: { k: data.k }, tpl: `x${data.y}z${count}`, plain: `p` })
    const r2 = await workflow.do('s2', 'rpcTwo', r1, { retries: 2, retryDelay: '5s', description: 'hello' })
    const active = data.users.filter((u: any) => u.active && !u.gone)
    const any1 = data.users.some((u: any) => u.ok)
    const all1 = data.users.every((u: any) => (u.ok || u.fine))
    switch (data.kind) {
      case 'a': await workflow.do('sa', 'rpcA', { v: r1.id }); break
      case 1: count = 1; break
      default: await workflow.do('sd', 'rpcD', {})
    }
    if (data.x) { await workflow.suspend('wait here') } else if (data.y) { await workflow.milestone('m1') } else await workflow.sleep('z', '2m')
    const approval = await workflow.approval('ok?', { expiry: '1d', approvers: 'admin', approverScope: 'ops', schema: EdgeDecision })
    await Promise.all(data.items.map(async (it: any) => { const q = await workflow.do('each', 'rpcEach', { id: it.id, c: count }) }))
    for (const u of data.users) { await workflow.do('seq', 'rpcSeq', { u }); if (u.ok) { await workflow.sleep('g', 7) } }
    name = 'y'
    flag = data.f
    count = data.cnt
    if (data.cancel) { throw new WorkflowCancelledException('stop') }
    return { r1, n: r2.name, count, name, lit: 5, d: data.zzz, tpl: `a`, ex: data.a + 1, ...r1 }
  },
})
export const wfB = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const [a, b] = await Promise.all([workflow.do('a', 'ra', data), workflow.do('b', 'rb', data)])
  return a
})
export const wfC = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const i of [1,2,3]) { await workflow.do('x', 'y', {}) }
  const {a, b} = await workflow.do('d', 'dd', {})
  if (data.x) { const inner = await workflow.do('i', 'ii', {}) }
  let a1 = 1, b1 = 2
  return { x: 1 }
})
export const scn = pikkuScenario({
  name: 'scn', 
  func: async ({}: any, data: any, { scenario, virtualUsers }: any) => {
    const g = await scenario.given('g1', 'giveFn', { a: 1 }, { virtualUser: virtualUsers['alice'] })
    await scenario.when('w1', 'whenFn', g)
    await scenario.then('t1', 'thenFn', {})
    await scenario.expectEventually('ee', 'eeFn', {}, (o: any) => o.ok, { virtualUser: virtualUsers.carol })
    await scenario.expectService('svc', 'emailService.send')
  },
})
export const g1 = pikkuWorkflowGraph({
  name: 'g-one', tags: ['a', 'b'], notes: ['n1'],
  nodes: { a: 'ra', b: 'rb', c: 'rc', 'd-e': 'rd' },
  config: {
    a: { next: { ok: 'b', no: ['c', 'd-e'] }, recover: 'c', compensate: false, mode: 'seq', retries: 3, retryDelay: '1s', notes: 'hi' },
    b: { next: 'c', input: (r: any, t: any, i: any) => { return { x: r('a', 'out'), y: i('p'), z: 5, w: [1, r('a'), -2.5], q: { k: 'v' }, s: t('$1-$0', [r('a','x'), r('a','y')]) } } },
    c: { input: (r: any) => ({ 'quoted': r('b', 'p') }), forEach: (r: any) => { return r('a', 'items') }, retryDelay: 100 },
  },
})
export const wfE = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const {a, b} = await workflow.do('d', 'dd', {})
})
export const wfF = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.x) { const inner = await workflow.do('i', 'ii', {}) }
})
export const wfG = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const u of data.users) { if (u.a) { await workflow.do('i', 'ii', {}) } }
  for (const u of data.users) { console.log(u) }
  const x = await workflow.do('i', dyn, {})
  await workflow.do('k', 'kk', {}, { compensate: true })
  let a1 = 1, b1 = 2
  debugger
})
export const wfH = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const [q, w] = await Promise.all([workflow.do('a', 'ra', data)])
})
export const wfI = pikkuWorkflowFunc(async ({}: any, { workflow }: any) => {
  const z = await workflow.do('a', 'ra', {})
  return { a: z.k, b: workflow.x.y, c: 3 }
})
export const wfDuplicateArms = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.a) {
    await workflow.do('Leaf subpath entries', 'ra', {})
  } else {
    await workflow.do('Leaf subpath entries', 'rb', {})
  }
})
export const wfDuplicateSequential = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('Twice', 'ra', {})
  await workflow.sleep('Twice', '1m')
})
export const wfSameSiteInLoop = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const id of data.ids) {
    await workflow.do(`Per ${id}`, 'ra', { id })
  }
})
export const wfSwitchFallsThrough = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
      await workflow.do('fa', 'ra', {})
    case 'b':
      await workflow.do('fb', 'rb', {})
      break
  }
})
export const wfSwitchDefaultFirst = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
    default:
      await workflow.do('fd', 'ra', {})
      break
    case 'b':
      await workflow.do('fe', 'rb', {})
  }
})
export const wfStepNamedLikeANodeId = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('step_1', 'ra', {})
  if (data.a) {
    await workflow.do('fx', 'rb', {})
  }
})
export const wfConstLiteralTypes = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const role = 'member'
  const limit = 5
  const on = true
  let n = 5
  await workflow.do('a', 'ra', { role, limit, on, n })
})
export const wfVirtualUserOnPlainStep = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('x', 'rx', {}, { virtualUser: virtualUsers.bob })
})
export const wfStepResultReassigned = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let x = await workflow.do('a', 'ra', {})
  x = x + 1
  await workflow.do('b', 'rb', { x })
})
export const wfStepInDefaultedName = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let x: any = 0
  if (data.go) { x = await workflow.do('a', 'ra', {}) }
  x = x + 1
  await workflow.do('b', 'rb', { x })
})
export const wfShadowsAWorkflowVariable = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let role = 'member'
  let rows = 0
  let err = 0
  if (data.x) { const role = await workflow.do('a', 'ra', {}); await workflow.do('a2', 'ra', { role }) }
  for (const rows of data.items) { await workflow.do('b', 'rb', { rows }) }
  try { await workflow.do('c', 'rc', {}) } catch (err) { await workflow.do('d', 'rd', { err }) }
  const names = data.items.filter((role: any) => role.on)
  await workflow.do('e', 're', { role, rows, err, names })
})
export const wfLetStepResults = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let seen: any
  let n = await workflow.do('first', 'ra', {})
  n += 1
  for (const id of data.ids) {
    await workflow.do(`use ${id}`, 'rb', { seen })
    seen = await workflow.do(`get ${id}`, 'rc', { id })
  }
  if (data.on) {
    let inner: any = 0
    if (data.go) { inner = await workflow.do('inner', 'rd', {}) }
    await workflow.do('use inner', 're', { inner, n })
  }
})
export const wfStepOutputReassigned = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let kept = data.items.filter((i: any) => i.on)
  kept = data.items
  await workflow.do('b', 'rb', { kept })
})
export const wfDestructNested = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { a, b: { c: renamed } } = data
  const { x, y: { z } } = await workflow.do('get', 'ra', { a })
  await workflow.do('use', 'rb', { renamed, x, z, id: workflow.runId, name: workflow.name })
})
export const wfDestructDefault = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { a = 1 } = data
  await workflow.do('use', 'rb', { a })
})
export const wfDestructRest = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { a, ...rest } = data
  await workflow.do('use', 'rb', { a, rest })
})
export const wfDestructArray = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const [first] = data.items
  await workflow.do('use', 'rb', { first })
})
export const wfDestructNestedArray = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { items: [first] } = data
  await workflow.do('use', 'rb', { first })
})
export const wfDestructLet = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let { a } = await workflow.do('get', 'ra', {})
  await workflow.do('use', 'rb', { a })
})
export const wfDestructComputed = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { a } = data.nested
  await workflow.do('use', 'rb', { a })
})
export const wfDestructComputedKey = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { [data.k]: v } = data
  await workflow.do('use', 'rb', { v })
})
export const wfDestructWire = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { runId } = workflow
  await workflow.do('use', 'rb', { runId })
})
export const wfDestructWaitFor = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { result } = await workflow.waitFor('w', { check: 'rc', until: (r: any) => r.ok, every: '1s', timeout: '1m' })
  await workflow.do('use', 'rb', { result })
})
export const wfDestructParallel = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (i: any) => {
    const { ok } = await workflow.do(`get ${i}`, 'ra', {})
    return ok
  }))
})
export const wfDestructAssign = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { a } = data
  // @ts-ignore
  a = 2
  await workflow.do('use', 'rb', { a })
})
export const wfDestructParamDefault = pikkuWorkflowFunc(async ({}: any, { a = 1 }: any, { workflow }: any) => {
  await workflow.do('use', 'rb', { a })
})
export const wfRunIdCall = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('use', 'rb', { id: workflow.runId() })
})
export const wfRunIdAssign = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  workflow.runId = 'x'
})
export const wfWireOtherProp = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('use', 'rb', { run: workflow.getRun })
})
export const wfDestructReassignedInput = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  data = await workflow.do('s0', 'ra', {})
  const { a } = data
  await workflow.do('s', 'rb', { a })
})
export const wfDestructReassignedInputInIf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.go) {
    data = await workflow.do('s0', 'ra', {})
  }
  const { a } = data
  await workflow.do('s', 'rb', { a })
})
export const wfDestructPrototype = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { constructor } = data
  await workflow.do('s', 'rb', { c: constructor })
})
export const wfDestructProtoNested = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { a: { __proto__: p, prototype: q } } = data
  await workflow.do('s', 'rb', { p, q })
})
export const wfDestructParamPrototype = pikkuWorkflowFunc(async ({}: any, { constructor: c }: any, { workflow }: any) => {
  await workflow.do('s', 'rb', { c })
})
export const wfDestructOddKeys = pikkuWorkflowFunc(async ({}: any, { "it's": a, 'line\nbreak': { b } }: any, { workflow }: any) => {
  await workflow.do('s', 'rb', { a, b })
})
export const wfApprovalShorthand = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const approvers = data.who
  const expiry = data.expiry
  const r = await workflow.approval('ok', { schema: EdgeDecision, approvers, expiry })
  return r
})
export const wfApprovalSpread = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const r = await workflow.approval('ok', { schema: EdgeDecision, approvers: 'any', ...data.opts })
  return r
})
export const wfInputReassignedInIf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.x) {
    data = await workflow.do('s0', 'ra', {})
  }
  await workflow.do('s', 'rb', { a: data.a })
})
export const wfInputReassignedInLoop = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const x of data.items) {
    await workflow.do('s', 'rb', { a: data.a, x })
    data = await workflow.do('s0', 'ra', {})
  }
})
export const wfInputReassignedInTry = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  try {
    data = await workflow.do('s0', 'ra', {})
  } catch (e) {
    await workflow.do('s1', 'rb', {})
  }
  await workflow.do('s', 'rb', { a: data.a })
})
export const wfRpcNameTemplate = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('s', `rpc${data.kind}`, {})
  await workflow.sleep('z', '1s')
})
export const wfRpcNameLet = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let rpc = 'ra'
  if (data.b) {
    rpc = 'rb'
  }
  await workflow.do('s', rpc, {})
  await workflow.sleep('z', '1s')
})
export const wfOptionsFromInput = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('s', 'ra', {}, { retries: data.n, retryDelay: `${data.d}s`, description: `d${data.e}` })
  await workflow.sleep('z', '1s')
})
export const wfOptionsShapes = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const retries = 3
  await workflow.do('s', 'ra', {}, { retries, timeout: 5, ...data.o })
  await workflow.do('s2', 'ra', {}, data.opts)
})
export const wfSleepComputed = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const d = `${data.a}s`
  await workflow.sleep('z1', `${data.a}s`)
  await workflow.sleep('z2', d)
  await workflow.sleep('z3', '1' + data.a)
  await workflow.sleep('z4', `${workflow.runId}`)
})
export const wfInheritedReads = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const r = await workflow.do('s', 'ra', {})
  await workflow.do('t', 'rb', { u: r.toUpperCase, s: data.toString, m: data.s.trim, k: r['valueOf'] })
})
export const wfInheritedDestructure = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { length, toUpperCase } = await workflow.do('s', 'ra', {})
  const { hasOwnProperty: h } = data
  await workflow.do('t', 'rb', { length, u: toUpperCase, h })
})
type EdgeTyped = { filter: string; values: number[]; name: string; items: { id: string }[] }
export const wfInheritedTyped = pikkuWorkflowFunc(async ({}: any, data: EdgeTyped, { workflow }: any) => {
  const { filter, values } = data
  await workflow.do('t', 'rb', { filter, values, f: data.filter, n: data.values.length, u: data.name.toUpperCase(), ids: data.items.map((x) => x.id) })
  await workflow.sleep('z', '1s')
})
export const wfInheritedTypedRefused = pikkuWorkflowFunc(async ({}: any, data: EdgeTyped, { workflow }: any) => {
  await workflow.do('t2', 'rb', { m: data.values.filter, u: data.name['toUpperCase'] })
})
export const wfStepIntoInputProperty = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  data.x = await workflow.do('s1', 'ra', {})
  await workflow.do('s2', 'rb', { x: data.x })
})
export const wfStepIntoLetProperty = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let cur = { x: 'orig' }
  if (data.flag) {
    cur.x = await workflow.do('s1', 'ra', {})
  }
  await workflow.do('s2', 'rb', { x: cur.x })
})
export const wfInputDefault = pikkuWorkflowFunc(async ({}: any, data: any = { d: 1 }, { workflow }: any) => {
  await workflow.do('s', 'rb', data)
})
export const wfInputPatternDefault = pikkuWorkflowFunc(async ({}: any, { a }: any = { a: 1 }, { workflow }: any) => {
  await workflow.do('s', 'rb', { a })
})
export const wfInheritedConstKey = pikkuWorkflowFunc(async ({}: any, data: { s: string }, { workflow }: any) => {
  const k = 'padEnd'
  await workflow.do('s', 'rb', { x: data.s[k] })
})
export const wfInheritedOnAny = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('s', 'rb', { m: data.items.map, q: data.search, t: data.trim, s: data.valueOf })
})
const OPTION_KEY = 'retries'
export const wfComputedOptionKey = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('s', 'ra', {}, { [OPTION_KEY]: 3 })
  await workflow.sleep('z', '1s')
})
export const wfComputedApprovalKey = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const r = await workflow.approval('ok', { schema: EdgeDecision, approvers: 'any', ['expiry']: '1h' })
  return r
})
const FN_SAT = 'ra' satisfies string
export const wfExactOptionSpellings = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const retries = 2
  await workflow.do('s', FN_SAT, {}, { retries, 'retryDelay': '1s', compensate: (false) })
  ;(data = await workflow.do('s2', 'rb', {}))
  await workflow.do('s3', 'rb', { a: data.a })
})
export const wfNegativeOptions = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('s', 'ra', {}, { retries: -1, retryDelay: -5 })
  await workflow.sleep('z', '1s')
})
