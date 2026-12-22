import { test, describe } from 'node:test'
import * as assert from 'assert'
import { serializeAgentTypes } from '../../../../src/functions/wirings/agent/serialize-agent-types.js'

describe('serializeAgentTypes', () => {
  test('reads model declarations only from the current package', () => {
    const emit = (addon?: string) =>
      serializeAgentTypes('f', 'm', 'a', 'map', 's', 'sc', 'aliases', addon)
    assert.match(emit(), /export type \{ AgentMap, ModelAlias \}/)
    assert.match(emit(), /export const getModelDefinitions/)
    assert.match(emit(), /pikkuState\(null, 'agent', 'modelDefinitions'\)/)
    assert.match(
      emit('tools'),
      /pikkuState\("tools", 'agent', 'modelDefinitions'\)/
    )
  })

  test('the agent leaf carries the types an app names', () => {
    const out = serializeAgentTypes('f', 'm', 'a', 'map', 's', 'sc')
    assert.match(
      out,
      /export type \{ AgentInput, AgentStreamEvent \} from '@pikku\/core\/agent'/
    )
  })
})
