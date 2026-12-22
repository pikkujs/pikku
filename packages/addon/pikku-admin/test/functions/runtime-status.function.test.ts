import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InMemoryTriggerSourceStore } from '@pikku/core/services'

import { triggerListenerStatus } from '../../src/functions/trigger-listener-status.function.js'
import { messagingStatus } from '../../src/functions/messaging-status.function.js'
import { triggerDeclarations } from '../../src/functions/trigger-declarations.function.js'

const call = (fn: { func: unknown }, services: object) =>
  (fn.func as (s: never, d: never, w: never) => Promise<unknown>)(
    services as never,
    null as never,
    {} as never
  )

test('listener status lists what the trigger runner recorded', async () => {
  const triggerSourceStore = new InMemoryTriggerSourceStore()
  await triggerSourceStore.recordListenerStatus('poller', {
    state: 'running',
    startedAt: '2026-01-01T00:00:00.000Z',
  })
  assert.deepEqual(await call(triggerListenerStatus, { triggerSourceStore }), {
    listeners: [
      {
        name: 'poller',
        state: 'running',
        startedAt: '2026-01-01T00:00:00.000Z',
        lastFiredAt: null,
        error: null,
      },
    ],
  })
})

test('messaging status lists what the messaging runner recorded', async () => {
  const triggerSourceStore = new InMemoryTriggerSourceStore()
  await triggerSourceStore.recordMessagingStatus('slack', {
    rejected: { at: '2026-01-01T00:00:00.000Z', reason: 'bad signature' },
  })
  assert.deepEqual(await call(messagingStatus, { triggerSourceStore }), {
    messaging: [
      {
        name: 'slack',
        verifiedAt: null,
        lastMessageAt: null,
        rejected: { at: '2026-01-01T00:00:00.000Z', reason: 'bad signature' },
      },
    ],
  })
})

test('a store written before status existed answers empty, not an error', async () => {
  const triggerSourceStore = {
    listTriggerSources: async () => [],
  }
  assert.deepEqual(await call(triggerListenerStatus, { triggerSourceStore }), {
    listeners: [],
  })
  assert.deepEqual(await call(messagingStatus, { triggerSourceStore }), {
    messaging: [],
  })
})

test('no store at all is refused like the trigger source list is', async () => {
  await assert.rejects(
    call(triggerListenerStatus, {}),
    /No triggerSourceStore is configured/
  )
  await assert.rejects(
    call(messagingStatus, {}),
    /No triggerSourceStore is configured/
  )
})

test('the declarations come from the meta service, empty when it has none', async () => {
  const declared = { disabledTriggers: ['off'], listenerSources: ['poller'] }
  assert.deepEqual(
    await call(triggerDeclarations, {
      metaService: { getTriggerDeclarationsMeta: async () => declared },
    }),
    declared
  )
  assert.deepEqual(await call(triggerDeclarations, { metaService: {} }), {
    disabledTriggers: [],
    listenerSources: [],
  })
})

test('every status read declares a read scope and a description', () => {
  for (const [fn, scope] of [
    [triggerListenerStatus, 'admin:triggers:read'],
    [messagingStatus, 'admin:messaging:read'],
    [triggerDeclarations, 'admin:triggers:read'],
  ] as const) {
    const config = fn as unknown as { scopes: string[]; description: string }
    assert.deepEqual(config.scopes, [scope])
    assert.ok(config.description.length > 20)
  }
})
