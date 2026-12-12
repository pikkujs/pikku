/**
 * Runs every `pikkuWorkflowGraph` of this project, and the hand-built graphs
 * the core tests pin, on both graph engines (the graph runner and the walker
 * that runs graphs on the workflow wire), inline and queued, against
 * deterministic fake RPCs. The runs may differ only where the owner approved
 * it; each queued run is then repeated with the engine switched part way
 * through, which must land where a walker run does.
 *
 * Expects: pikku has been run first to generate .pikku/
 */

import assert from 'node:assert/strict'
import { test, describe } from 'node:test'
import { pikkuState } from '@pikku/core/state'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { RPCNotFoundError } from '@pikku/core/rpc'
import { setGraphEngine } from '../../../../packages/core/dist/wirings/workflow/graph/graph-engine.js'
import { GRAPH_FIXTURES } from '../../../../packages/core/test/wirings/workflow/graph/graph-fixtures.js'
import type { GraphFixture } from '../../../../packages/core/test/wirings/workflow/graph/graph-fixtures.js'
import {
  OWNER_APPROVED_DIFFERENCES,
  differences,
  runFixture,
  unexplained,
  type ParityKit,
  type ParityMode,
} from '../../../../packages/core/test/wirings/workflow/graph/graph-parity.js'

import '../../.pikku/pikku-bootstrap.gen.js'

const kit: ParityKit = {
  InMemoryWorkflowService,
  pikkuState,
  setGraphEngine,
  notFound: (rpcName) => new RPCNotFoundError(rpcName),
}

const MODES: ParityMode[] = ['inline', 'queued']

/** What each project graph is started with, and the replies its sources must give for it to fan out. */
const projectGraphs: Record<
  string,
  { input: unknown; rpcs: GraphFixture['rpcs'] }
> = {
  crashReclaimGraph: { input: { crashes: 0 }, rpcs: {} },
  graphCyclicRetry: {
    input: {},
    rpcs: {
      cyclicBegin: () => ({ attempts: 3 }),
      cyclicAttempt: (_data, wire, { attempt }) => {
        wire.graph.branch(attempt >= 3 ? 'done' : 'again')
        return { attempt }
      },
    },
  },
  graphOnboarding: { input: { email: 'a@example.com' }, rpcs: {} },
  graphRunLeaseContention: {
    input: { width: 3, releaseAt: 0 },
    rpcs: {
      contentionItems: (data) => ({
        items: Array.from({ length: data.width }, (_, index) => ({
          index,
          releaseAt: data.releaseAt,
        })),
      }),
    },
  },
  graphShipmentFanout: {
    input: { orderId: 'order-1' },
    rpcs: {
      shipmentList: () => ({
        shipments: [
          { shipmentId: 's1', weightKg: 2 },
          { shipmentId: 's2', weightKg: 5 },
        ],
      }),
    },
  },
  graphShipmentFanoutSequential: {
    input: { orderId: 'order-1' },
    rpcs: {
      shipmentList: () => ({
        shipments: [
          { shipmentId: 's1', weightKg: 2 },
          { shipmentId: 's2', weightKg: 5 },
        ],
      }),
    },
  },
}

const echoing =
  (rpcName: string): GraphFixture['rpcs'][string] =>
  (data) => ({ rpc: rpcName, input: data })

const projectFixtures = (): GraphFixture[] => {
  const meta = pikkuState(null, 'workflows', 'meta') as Record<string, any>
  return Object.values(meta)
    .filter((m) => m.source === 'graph' && m.nodes)
    .map((m) => {
      const known = projectGraphs[m.name]
      const rpcs: GraphFixture['rpcs'] = { ...known?.rpcs }
      for (const node of Object.values(m.nodes) as any[]) {
        rpcs[node.rpcName] ??= echoing(node.rpcName)
      }
      return {
        name: m.name,
        entry: m.entryNodeIds ?? [],
        nodes: m.nodes,
        input: known?.input ?? {},
        rpcs,
      }
    })
}

const corpus = (): GraphFixture[] => [...projectFixtures(), ...GRAPH_FIXTURES]

const render = (found: ReturnType<typeof differences>) =>
  found
    .map(
      (d) =>
        `${d.path}: runner ${JSON.stringify(d.left)} walker ${JSON.stringify(d.right)}`
    )
    .join('\n')

describe('the graph runner and the graph walker', () => {
  test('there are graphs to compare', () => {
    assert.ok(projectFixtures().length >= 5, `${projectFixtures().length}`)
    console.log(
      `corpus: ${projectFixtures().length} project graphs + ${GRAPH_FIXTURES.length} hand-built graphs, ${corpus().length * MODES.length} runs on each engine`
    )
  })

  for (const fixture of corpus()) {
    for (const mode of MODES) {
      test(`${fixture.name} [${mode}] runs the same on both`, async () => {
        const runner = (
          await runFixture(kit, fixture, { engine: 'runner', mode })
        ).snapshot
        const walker = (
          await runFixture(kit, fixture, { engine: 'walker', mode })
        ).snapshot
        const rest = unexplained(
          fixture.name,
          mode,
          differences(runner, walker),
          OWNER_APPROVED_DIFFERENCES
        )
        assert.equal(rest.length, 0, `unapproved differences:\n${render(rest)}`)
      })
    }

    test(`${fixture.name} [queued] survives a switch from runner to walker at every job`, async () => {
      const walker = (
        await runFixture(kit, fixture, { engine: 'walker', mode: 'queued' })
      ).snapshot
      const whole = await runFixture(kit, fixture, {
        engine: 'runner',
        mode: 'queued',
      })
      for (let jobs = 0; jobs <= whole.jobsRun; jobs++) {
        const resumed = (
          await runFixture(kit, fixture, {
            engine: 'runner',
            mode: 'queued',
            switchAfter: { jobs, then: 'walker' },
          })
        ).snapshot
        const rest = unexplained(
          fixture.name,
          'queued',
          differences(resumed, walker),
          OWNER_APPROVED_DIFFERENCES
        )
        assert.equal(
          rest.length,
          0,
          `switching after ${jobs} of ${whole.jobsRun} jobs:\n${render(rest)}`
        )
      }
    })
  }
})
