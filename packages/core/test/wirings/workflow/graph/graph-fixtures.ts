/**
 * Hand-built graphs with deterministic fake RPCs, shared by the tests that
 * hold two ways of running a `pikkuWorkflowGraph` to the same behaviour. Pure
 * data: nothing here imports the engine, so a verifier can run the same
 * corpus against a built package.
 */

export interface FakeRpcContext {
  /** How many times this RPC has been called in the run, counting this call. */
  attempt: number
  notFound: (rpcName: string) => Error
}

export type FakeRpc = (
  data: any,
  wire: any,
  context: FakeRpcContext
) => unknown | Promise<unknown>

export interface GraphFixture {
  name: string
  entry: string[]
  nodes: Record<string, Record<string, unknown>>
  input?: unknown
  startNode?: string
  rpcs: Record<string, FakeRpc>
  /** RPCs that declare a compensation; it records the call and returns nothing. */
  compensating?: string[]
  /** Nodes that are agents: the reply an agent gives to its input. */
  agents?: Record<string, (data: any) => unknown>
}

const ref = (nodeId: string, path?: string) => ({ $ref: nodeId, path })

const node = (nodeId: string, rest: Record<string, unknown> = {}) => ({
  nodeId,
  rpcName: nodeId,
  retries: 0,
  ...rest,
})

const nodesOf = (
  entries: Record<string, Record<string, unknown>>
): Record<string, Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(entries).map(([id, n]) => [id, node(id, n)])
  )

const ok =
  (value: unknown = {}): FakeRpc =>
  () =>
    value

const echo: FakeRpc = (data) => ({ echoed: data })

const failing =
  (message = 'boom'): FakeRpc =>
  () => {
    throw new Error(message)
  }

const failTimes =
  (times: number): FakeRpc =>
  (_data, _wire, { attempt }) => {
    if (attempt <= times) throw new Error(`failure ${attempt}`)
    return { attempt }
  }

export const GRAPH_FIXTURES: GraphFixture[] = [
  {
    name: 'linear',
    entry: ['a'],
    input: { seed: 3 },
    nodes: nodesOf({
      a: { next: 'b', input: { n: ref('trigger', 'seed') } },
      b: { next: 'c', input: { x: ref('a', 'echoed.n') } },
      c: { input: { y: ref('b', 'echoed.x'), z: ref('a') } },
    }),
    rpcs: { a: echo, b: echo, c: echo },
  },
  {
    name: 'entryTakesTriggerInput',
    entry: ['a'],
    input: { who: 'trigger' },
    nodes: nodesOf({ a: {} }),
    rpcs: { a: echo },
  },
  {
    name: 'parallelJoin',
    entry: ['start'],
    nodes: nodesOf({
      start: { next: ['left', 'right'] },
      left: { input: { side: 'l' } },
      right: { input: { side: 'r' } },
      join: {
        input: {
          l: ref('left', 'echoed.side'),
          r: ref('right', 'echoed.side'),
        },
      },
    }),
    rpcs: { start: ok({ go: true }), left: echo, right: echo, join: echo },
  },
  {
    name: 'branchLeft',
    entry: ['decide'],
    nodes: nodesOf({
      decide: { next: { left: 'l', right: 'r' } },
      l: { next: 'tail', input: { from: ref('decide', 'who') } },
      r: { input: { from: ref('decide', 'who') } },
      tail: { input: { l: ref('l', 'echoed.from') } },
    }),
    rpcs: {
      decide: (_data, wire) => {
        wire.graph.branch('left')
        return { who: 'decide' }
      },
      l: echo,
      r: echo,
      tail: echo,
    },
  },
  {
    name: 'branchRightArray',
    entry: ['decide'],
    nodes: nodesOf({
      decide: { next: { left: 'l', right: ['r1', 'r2'] } },
      l: {},
      r1: {},
      r2: {},
    }),
    rpcs: {
      decide: (_data, wire) => {
        wire.graph.branch('right')
        return {}
      },
      l: ok(),
      r1: ok({ one: 1 }),
      r2: ok({ two: 2 }),
    },
  },
  {
    name: 'branchWithNoMatchingArm',
    entry: ['decide'],
    nodes: nodesOf({
      decide: { next: { left: 'l' } },
      l: {},
    }),
    rpcs: {
      decide: (_data, wire) => {
        wire.graph.branch('nowhere')
        return {}
      },
      l: ok(),
    },
  },
  {
    name: 'joinOnAnUntakenBranch',
    entry: ['decide'],
    nodes: nodesOf({
      decide: { next: { left: 'l', right: 'r' } },
      l: { next: 'join' },
      r: { next: 'join' },
      join: { input: { l: ref('l', 'v'), r: ref('r', 'v') } },
    }),
    rpcs: {
      decide: (_data, wire) => {
        wire.graph.branch('left')
        return {}
      },
      l: ok({ v: 1 }),
      r: ok({ v: 2 }),
      join: echo,
    },
  },
  {
    name: 'stateWrites',
    entry: ['a'],
    nodes: nodesOf({
      a: { next: 'b' },
      b: { next: 'c' },
      c: {},
    }),
    rpcs: {
      a: async (_data, wire) => {
        await wire.graph.setState('total', 1)
        await wire.graph.setState('who', 'a')
        return {}
      },
      b: async (_data, wire) => {
        const state = await wire.graph.getState()
        await wire.graph.setState('total', (state.total as number) + 10)
        return { saw: state.who }
      },
      c: async (_data, wire) => ({ state: await wire.graph.getState() }),
    },
  },
  {
    name: 'loopUntilThird',
    entry: ['begin'],
    nodes: nodesOf({
      begin: { next: 'attempt' },
      attempt: { next: { again: 'attempt', done: 'finish' } },
      finish: { input: { count: ref('attempt', 'count') } },
    }),
    rpcs: {
      begin: ok(),
      attempt: (_data, wire, { attempt }) => {
        wire.graph.branch(attempt >= 3 ? 'done' : 'again')
        return { count: attempt }
      },
      finish: echo,
    },
  },
  {
    name: 'failureEndsTheRun',
    entry: ['a', 'b'],
    nodes: nodesOf({ a: { next: 'after' }, b: {}, after: {} }),
    rpcs: { a: failing('a broke'), b: ok({ fine: true }), after: ok() },
  },
  {
    name: 'retriesUntilItSucceeds',
    entry: ['flaky'],
    nodes: nodesOf({
      flaky: { retries: 2, retryDelay: 0, next: 'next' },
      next: { input: { got: ref('flaky', 'attempt') } },
    }),
    rpcs: { flaky: failTimes(2), next: echo },
  },
  {
    name: 'retriesRunOut',
    entry: ['broken'],
    nodes: nodesOf({ broken: { retries: 1, retryDelay: 0 } }),
    rpcs: { broken: failing('always') },
  },
  {
    name: 'retriesLeftToTheEngine',
    entry: ['flaky'],
    nodes: nodesOf({
      flaky: { retries: undefined, retryDelay: 0, next: 'next' },
      next: {},
    }),
    rpcs: { flaky: failTimes(1), next: ok() },
  },
  {
    name: 'recoverRunsTheRecoverNode',
    entry: ['a'],
    nodes: nodesOf({
      a: { recover: 'fallback', next: 'after' },
      fallback: {},
      after: {},
    }),
    rpcs: {
      a: failing('a failed'),
      fallback: (_data, wire) => ({ from: wire.graph.recoveringFrom?.nodeId }),
      after: ok(),
    },
  },
  {
    name: 'recoverIgnoreCarriesOn',
    entry: ['a'],
    nodes: nodesOf({
      a: { recover: 'ignore', next: 'b' },
      b: {},
    }),
    rpcs: { a: failing(), b: ok({ ran: true }) },
  },
  {
    name: 'recoverInALoop',
    entry: ['begin'],
    nodes: nodesOf({
      begin: { next: 'work' },
      work: { recover: 'fallback', next: 'finish' },
      fallback: { next: { again: 'work', done: 'finish' } },
      finish: {},
    }),
    rpcs: {
      begin: ok(),
      work: failing('work failed'),
      fallback: async (_data, wire, { attempt }) => {
        await wire.graph.setState('fallbacks', attempt)
        wire.graph.branch(attempt >= 3 ? 'done' : 'again')
        return { attempt }
      },
      finish: ok(),
    },
  },
  {
    name: 'forEachParallel',
    entry: ['list'],
    nodes: nodesOf({
      list: { next: 'each' },
      each: {
        forEach: ref('list', 'rows'),
        input: { value: ref('$item') },
        next: 'sum',
      },
      sum: { input: { all: ref('each') } },
    }),
    rpcs: {
      list: ok({ rows: [1, 2, 3] }),
      each: (data) => ({ doubled: data.value * 2 }),
      sum: echo,
    },
  },
  {
    name: 'forEachSequential',
    entry: ['list'],
    nodes: nodesOf({
      list: { next: 'each' },
      each: {
        forEach: ref('list', 'rows'),
        mode: 'sequential',
        input: { value: ref('$item', 'id') },
      },
    }),
    rpcs: {
      list: ok({ rows: [{ id: 'x' }, { id: 'y' }] }),
      each: echo,
    },
  },
  {
    name: 'forEachOverNothing',
    entry: ['list'],
    nodes: nodesOf({
      list: { next: 'each' },
      each: { forEach: ref('list', 'rows'), next: 'done' },
      done: {},
    }),
    rpcs: { list: ok({ rows: [] }), each: ok(), done: ok({ ran: true }) },
  },
  {
    name: 'forEachItemRecovered',
    entry: ['list'],
    nodes: nodesOf({
      list: { next: 'each' },
      each: {
        forEach: ref('list', 'rows'),
        input: { value: ref('$item') },
        recover: 'handle',
      },
      handle: {},
    }),
    rpcs: {
      list: ok({ rows: [1, 2, 3] }),
      each: (data) => {
        if (data.value === 2) throw new Error('item two')
        return { ok: data.value }
      },
      handle: (_data, wire) => ({ item: wire.graph.recoveringFrom?.stepName }),
    },
  },
  {
    name: 'forEachItemRecoveredWithNext',
    entry: ['list'],
    nodes: nodesOf({
      list: { next: 'each' },
      each: {
        forEach: ref('list', 'rows'),
        input: { value: ref('$item') },
        recover: 'handle',
        next: 'finish',
      },
      handle: {},
      finish: {},
    }),
    rpcs: {
      list: ok({ rows: [1, 2, 3] }),
      each: (data) => {
        if (data.value === 2) throw new Error('item two')
        return {}
      },
      handle: ok(),
      finish: ok(),
    },
  },
  {
    name: 'compensationUnwindsNewestFirst',
    entry: ['a'],
    nodes: nodesOf({ a: { next: 'b' }, b: { next: 'c' }, c: {} }),
    compensating: ['a', 'b'],
    rpcs: { a: ok({ a: 1 }), b: ok({ b: 1 }), c: failing('c broke') },
  },
  {
    name: 'compensationSkipsOptOut',
    entry: ['a'],
    nodes: nodesOf({
      a: { next: 'b' },
      b: { next: 'c', compensate: false },
      c: {},
    }),
    compensating: ['a', 'b'],
    rpcs: { a: ok(), b: ok(), c: failing() },
  },
  {
    name: 'compensationAfterARecovery',
    entry: ['a'],
    nodes: nodesOf({
      a: { next: 'b' },
      b: { recover: 'rescue', next: 'c' },
      rescue: {},
      c: {},
    }),
    compensating: ['a', 'b', 'rescue'],
    rpcs: { a: ok(), b: failing(), rescue: ok(), c: failing('later') },
  },
  {
    name: 'agentNode',
    entry: ['ask'],
    nodes: nodesOf({
      ask: { next: 'use', input: { question: 'why' } },
      use: { input: { answer: ref('ask', 'answer') } },
    }),
    agents: { ask: (data) => ({ answer: `because ${data.question}` }) },
    rpcs: { use: echo },
  },
  {
    name: 'missingRpc',
    entry: ['gone'],
    nodes: nodesOf({ gone: { retries: 3 } }),
    rpcs: {
      gone: (_data, _wire, { notFound }) => {
        throw notFound('gone')
      },
    },
  },
  {
    name: 'startNodeIsScoped',
    entry: ['first', 'second'],
    startNode: 'second',
    nodes: nodesOf({
      first: { next: 'afterFirst' },
      second: { next: 'afterSecond' },
      afterFirst: {},
      afterSecond: {},
    }),
    rpcs: {
      first: ok(),
      second: ok(),
      afterFirst: ok(),
      afterSecond: ok(),
    },
  },
]

export const fixtureNamed = (name: string): GraphFixture => {
  const found = GRAPH_FIXTURES.find((fixture) => fixture.name === name)
  if (!found) throw new Error(`no graph fixture named '${name}'`)
  return found
}
