import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  deserializeInspectorState,
  getInitialInspectorState,
  serializeInspectorState,
} from '../../src/index.js'

describe('inspector state keeps the trigger declarations the runtime meta drops', () => {
  test('disabled triggers and listener sources survive a round trip', () => {
    const state = getInitialInspectorState('/project')
    state.triggers.disabledTriggers = ['off']
    state.triggers.listenerSources = ['poller', 'inline-source']

    const back = deserializeInspectorState(
      JSON.parse(JSON.stringify(serializeInspectorState(state)))
    )

    assert.deepEqual(back.triggers.disabledTriggers, ['off'])
    assert.deepEqual(back.triggers.listenerSources, ['poller', 'inline-source'])
  })

  test('a state that declares neither stays as it was', () => {
    const serialized = serializeInspectorState(
      getInitialInspectorState('/project')
    )
    assert.equal('disabledTriggers' in serialized.triggers, false)
    assert.equal('listenerSources' in serialized.triggers, false)
    const back = deserializeInspectorState(serialized)
    assert.equal(back.triggers.disabledTriggers, undefined)
  })
})
