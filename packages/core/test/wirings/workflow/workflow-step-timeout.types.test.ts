import { describe, test } from 'node:test'
import type {
  PikkuWorkflowWire,
  RpcStepMeta,
  WorkflowExpectErrorOptions,
  WorkflowExpectEventuallyOptions,
} from '../../../src/wirings/workflow/dsl/workflow-dsl.types.js'

/** Never called: the assertions here are the ones the type checker makes. */
const steps = (workflow: PikkuWorkflowWire) => [
  () => workflow.do('rpc', 'fn', {}, { timeout: '30s' }),
  () => workflow.do('rpc', 'fn', {}, { timeout: 30_000 }),
  () => workflow.do('closure', async () => 1, { retries: 1 }),
  // @ts-expect-error a closure step takes no timeout
  () => workflow.do('closure', async () => 1, { timeout: '30s' }),
]

// The expect steps are generated per project (scenario types), so what core can
// pin is their options types.
const expectEventually: WorkflowExpectEventuallyOptions = {
  within: '1s',
  // @ts-expect-error an expect step takes no timeout
  timeout: '1s',
}
const expectError: WorkflowExpectErrorOptions = {
  matches: 'boom',
  // @ts-expect-error an expect step takes no timeout
  timeout: '1s',
}

const extracted: RpcStepMeta = {
  type: 'rpc',
  stepName: 'rpc',
  rpcName: 'fn',
  options: { timeout: '30s' },
}

describe('a step timeout', () => {
  test('is accepted by the RPC form of do alone', () => {
    void steps
    void expectEventually
    void expectError
    void extracted
  })
})
