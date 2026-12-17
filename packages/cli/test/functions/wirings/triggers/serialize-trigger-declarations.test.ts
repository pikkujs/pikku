import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { serializeTriggerDeclarationsMeta } from '../../../../src/functions/wirings/triggers/serialize-trigger-meta.js'

describe('serializeTriggerDeclarationsMeta', () => {
  test('lists the disabled triggers and listener sources, sorted', () => {
    assert.deepEqual(
      serializeTriggerDeclarationsMeta({
        disabledTriggers: ['zeta', 'off'],
        listenerSources: ['poller', 'inline-source'],
      }),
      {
        disabledTriggers: ['off', 'zeta'],
        listenerSources: ['inline-source', 'poller'],
      }
    )
  })

  test('an inspector that reported neither gives two empty lists', () => {
    assert.deepEqual(serializeTriggerDeclarationsMeta({}), {
      disabledTriggers: [],
      listenerSources: [],
    })
  })
})
