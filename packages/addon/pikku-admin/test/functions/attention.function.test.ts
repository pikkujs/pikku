import assert from 'node:assert/strict'
import { before, beforeEach, test } from 'node:test'

import {
  InMemoryAttentionResultStore,
  addAttentionFunc,
  pikkuAttentionFunc,
} from '@pikku/core/attention-func'
import { pikkuState } from '@pikku/core/state'

import { getAttention } from '../../src/functions/get-attention.function.js'
import { refreshAttention } from '../../src/functions/refresh-attention.function.js'

const widget = 'health.verdict'
let attentionResults: InMemoryAttentionResultStore

before(() => {
  pikkuState(null, 'attention', 'meta')[widget] = {
    widget,
    every: '1m',
    schedule: '*/1 * * * *',
  }
  addAttentionFunc(
    widget,
    pikkuAttentionFunc({ widget, every: '1m', func: async () => undefined })
  )
})

beforeEach(() => {
  attentionResults = new InMemoryAttentionResultStore()
})

test('a widget that has never run reads as null', async () => {
  assert.equal(
    await getAttention.func(
      { attentionResults } as never,
      { projectKey: 'p1', widget } as never,
      {} as never
    ),
    null
  )
})

test('a refresh checks the widget, starts no workflow and reads what it stored', async () => {
  const result = await refreshAttention.func(
    { attentionResults } as never,
    { projectKey: 'p1', widget } as never,
    { rpc: {} } as never
  )
  assert.equal(result?.status, 'quiet')
  assert.equal(
    (
      await getAttention.func(
        { attentionResults } as never,
        { projectKey: 'p1', widget } as never,
        {} as never
      )
    )?.status,
    'quiet'
  )
})

test('a widget with no attention func is refused', async () => {
  await assert.rejects(
    getAttention.func(
      { attentionResults } as never,
      { projectKey: 'p1', widget: 'nope.nope' } as never,
      {} as never
    ),
    /No attention func is registered/
  )
})

test('a manual refresh hands the func the full services and honours config.attention', async () => {
  const other = 'health.services'
  pikkuState(null, 'attention', 'meta')[other] = {
    widget: other,
    every: '1m',
    schedule: '*/1 * * * *',
  }
  let seen: any
  let calls = 0
  addAttentionFunc(
    other,
    pikkuAttentionFunc({
      widget: other,
      every: '1m',
      func: async (services: any) => {
        calls++
        seen = services.kysely
        throw new Error('nope')
      },
    })
  )
  const kysely = { marker: true }
  pikkuState(null, 'package', 'singletonServices', {
    kysely,
    config: { attention: { checkRetries: 2, retryDelayMs: 0 } },
  } as never)
  const result = await refreshAttention.func(
    { attentionResults } as never,
    { projectKey: 'p1', widget: other } as never,
    { rpc: {} } as never
  )
  assert.equal(
    seen,
    kysely,
    'the func saw the app services, not just the addon ones'
  )
  assert.equal(calls, 2, 'config.attention.checkRetries was honoured')
  assert.equal(result?.status, 'failed')
  assert.equal(result?.error, 'nope')
})
