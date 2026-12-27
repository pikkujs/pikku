import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  scenarioNodesCompiledAsRpc,
  staleScenarioGraphReason,
} from '../../../src/functions/commands/scenario-graph-check.js'

describe('scenarioNodesCompiledAsRpc', () => {
  test('a graph whose scenario calls are wireCall nodes is current', () => {
    assert.deepEqual(
      scenarioNodesCompiledAsRpc({
        nodes: {
          'two numbers': {
            flow: 'wireCall',
            method: 'given',
            stepName: 'two numbers',
          },
          'ada adds them': { flow: 'wireCall', method: 'do' },
          step_2: { flow: 'return' },
        } as any,
      }),
      []
    )
  })

  test('given/then compiled as plain RPC nodes are named, by step name when there is one', () => {
    assert.deepEqual(
      scenarioNodesCompiledAsRpc({
        nodes: {
          'the probe app is running': {
            rpcName: 'hasRunningProbe',
            scenarioStepPhase: 'given',
          },
          n2: {
            rpcName: 'addNumbers',
            stepName: 'ada adds them',
          },
          step_2: { flow: 'return' },
        } as any,
      }),
      ['the probe app is running', 'ada adds them']
    )
  })

  test('a scenario with no graph has nothing to flag', () => {
    assert.deepEqual(scenarioNodesCompiledAsRpc(undefined), [])
  })

  test('the reason names the steps and how to regenerate', () => {
    const reason = staleScenarioGraphReason(['a', 'b'])
    assert.match(reason, /older inspector: 'a', 'b'/)
    assert.match(reason, /pikku all/)
    assert.match(reason, /PIKKU_INSPECTOR_GO_BIN/)
  })
})
