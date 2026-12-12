/**
 * Holds the graph runner and the graph walker to the same behaviour: every
 * fixture runs on both engines, inline and queued, and the runs may differ
 * only where the owner approved it. A queued run that changes engine part way
 * through must end where a walker run would have.
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState } from '../../../../src/pikku-state.js'
import { setGraphEngine } from '../../../../src/wirings/workflow/graph/graph-engine.js'
import { RPCNotFoundError } from '../../../../src/wirings/rpc/rpc-runner.js'
import { GRAPH_FIXTURES } from './graph-fixtures.js'
import {
  OWNER_APPROVED_DIFFERENCES,
  differences,
  runFixture,
  unexplained,
  type ParityKit,
  type ParityMode,
} from './graph-parity.js'

const kit: ParityKit = {
  InMemoryWorkflowService,
  pikkuState,
  setGraphEngine,
  notFound: (rpcName) => new RPCNotFoundError(rpcName),
}

const MODES: ParityMode[] = ['inline', 'queued']

const render = (found: ReturnType<typeof differences>) =>
  found
    .map(
      (d) =>
        `${d.path}: runner ${JSON.stringify(d.left)} walker ${JSON.stringify(d.right)}`
    )
    .join('\n')

describe(`the runner and the walker agree (${GRAPH_FIXTURES.length} graphs)`, () => {
  for (const fixture of GRAPH_FIXTURES) {
    for (const mode of MODES) {
      test(`${fixture.name} [${mode}]`, async () => {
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
  }
})

describe('a queued run that changes engine part way through', () => {
  for (const fixture of GRAPH_FIXTURES) {
    test(`${fixture.name}: runner for k jobs, then the walker`, async () => {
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
