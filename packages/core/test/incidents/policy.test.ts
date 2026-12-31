import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defineIncidentPolicy as define,
  evaluateIncidents as evaluate,
  recovered,
} from '../../src/incidents/policy.js'
import type {
  IncidentCondition,
  OutcomeSample,
} from '../../src/incidents/contracts.js'
const policy = (when: IncidentCondition) =>
  define({
    name: 'Errors',
    description: 'Escalate faults',
    rules: [{ id: 'fault', action: 'incident', severity: 'critical', when }],
  })
const rows = (n: number, failures: number): OutcomeSample[] =>
  Array.from({ length: n }, (_, i) => ({
    at: i,
    outcome: i < failures ? 'fault' : 'success',
    durationMs: 1000,
  }))
test('exact boundaries, unavailable denominators and competing policies', () => {
  const burst = policy({ errors: 10, within: '30s' })
  assert.equal(
    evaluate({ burst }, rows(10, 10), 30000, false).action,
    'monitor'
  )
  assert.equal(
    evaluate({ burst }, rows(10, 10), 29999, false).action,
    'incident'
  )
  const rate = policy({ errorRate: 0.5, minRequests: 100, within: '1m' })
  assert.equal(evaluate({ rate }, rows(99, 50), 100, true).action, 'monitor')
  assert.equal(evaluate({ rate }, rows(100, 50), 100, false).action, 'monitor')
  const slow = define({
    ...burst,
    rules: [{ ...burst.rules[0], severity: 'high' }],
  })
  const decide = evaluate({ slow, rate }, rows(100, 50), 100, true)
  assert.equal(decide.severity, 'critical')
  assert.deepEqual(decide, evaluate({ rate, slow }, rows(100, 50), 100, true))
  assert.equal(decide.matches.length, 2)
})
test('latency needs successful samples, baseline and all consecutive windows', () => {
  const p = policy({
    p95: '1s',
    baselineMultiple: 2,
    minRequests: 2,
    within: '1m',
    consecutive: 2,
  })
  const data = rows(2, 0)
  const samples = data.concat(data.map((s) => ({ ...s, at: s.at + 60000 })))
  assert.equal(evaluate({ p }, data, 120000, true, 400).action, 'monitor')
  assert.equal(evaluate({ p }, samples, 120000, true).action, 'monitor')
  assert.equal(evaluate({ p }, samples, 120000, true, 500).action, 'incident')
})
test('recovery requires clean complete windows after the breach', () => {
  const r = {
    within: '1m',
    errorRateBelow: 0.01,
    consecutive: 2,
    minRequests: 2,
  } as const
  const data = rows(2, 0)
  const samples = data.concat(data.map((s) => ({ ...s, at: s.at + 60000 })))
  assert(!recovered(r, data, 0, 120000))
  assert(!recovered(r, samples, 0, 119999))
  assert(!recovered(r, samples, 1, 120000))
  assert(recovered(r, samples, 0, 120000))
})
test('reject invalid durations, counts, ambiguous metrics and rule ids', () => {
  for (const errors of [0, -1, 0.1, Infinity])
    assert.throws(() => policy({ errors, within: '1m' }))
  assert.throws(() => policy({ errors: 1, within: '25h' }))
  assert.throws(() => policy({ errorRate: 1.2, minRequests: 1, within: '1m' }))
  assert.throws(() =>
    policy({ errors: 2, errorRate: 0.1, minRequests: 10, within: '1m' })
  )
  const p = policy({ errors: 1, within: '1m' })
  assert.throws(() => define({ ...p, rules: [...p.rules, ...p.rules] }))
})

test('sustained counts require closed windows even when both sampled counts exceed the threshold', () => {
  const sustained = policy({ errors: 1, within: '1m', consecutive: 2 })
  const samples = [
    { at: 100, outcome: 'fault' as const },
    { at: 60100, outcome: 'fault' as const },
  ]
  assert.equal(
    evaluate({ sustained }, samples, 120000, false).action,
    'monitor'
  )
  assert.equal(
    evaluate({ sustained }, samples, 120000, true).action,
    'incident'
  )
})

test('covered rules use eligible evidence before the exclusive boundary to select the revision', async () => {
  const { compileThresholds, evaluateWindows } =
    await import('../../src/incidents/policy.js')
  const policies = {
    slow: policy({ p95: '2s', within: '1m', minRequests: 1 }),
    error: policy({ errorRate: 0.9, within: '1m', minRequests: 2 }),
  }
  const thresholds = compileThresholds(policies, [
    {
      policy: 'slow',
      rule: 'fault',
      metric: 'p95Ms',
      threshold: 1000,
      version: 'speed',
      effectiveAt: 90000,
    },
    {
      policy: 'error',
      rule: 'fault',
      metric: 'errorRate',
      threshold: 0.3,
      version: 'ratio',
      effectiveAt: 90000,
    },
  ])
  const samples: OutcomeSample[] = [
    { at: 70000, outcome: 'success', durationMs: 1200 },
    { at: 80000, outcome: 'fault' },
    { at: 90000, outcome: 'fault' },
    { at: 95000, outcome: 'success', durationMs: 1100 },
  ]
  const matches = (until: number, since = 0) =>
    evaluateWindows(
      policies,
      samples,
      until,
      true,
      undefined,
      since,
      thresholds
    ).decision.matches.map((m) => m.thresholdVersion)
  assert.deepEqual(matches(90000), [])
  assert.deepEqual(matches(95000), ['ratio'])
  assert.deepEqual(matches(95001), ['ratio', 'speed'])
  assert.deepEqual(matches(95001, 40000), [])
})

test('a positive rate that rounds to zero cannot page on all healthy traffic', () => {
  assert.throws(() =>
    policy({ errorRate: 1e-14, minRequests: 1, within: '1m' })
  )
  const p = policy({ errorRate: 0.0001, minRequests: 1, within: '1m' })
  assert.equal(evaluate({ p }, rows(1, 0), 100, true).action, 'monitor')
})

test('reject fields incompatible with the selected metric or action and malformed JSON values', () => {
  const p = policy({ errors: 10, within: '30s' })
  const rule = p.rules[0]
  for (const override of [
    { when: { ...rule.when, minRequests: 100 } },
    { when: { ...rule.when, consecutive: null } },
    { when: { ...rule.when, within: ['1m'] } },
    { when: { ...rule.when, latency: '5s' } },
    {
      when: {
        within: '1m',
        minRequests: 5,
        errorRate: 0.1,
        baselineMultiple: 2,
      },
    },
    { action: 'investigate', severity: 'critical' },
    { id: undefined },
  ]) {
    const value = JSON.parse(
      JSON.stringify({ ...p, rules: [{ ...rule, ...override }] })
    )
    assert.throws(() => define(value), JSON.stringify(override))
  }
  assert.throws(() =>
    define({
      ...p,
      recovery: {
        within: '1m',
        consecutive: 1,
        minRequests: 5,
        errorRateBelow: 0.2,
        p95: '1s',
      },
    })
  )
})

test('standalone preview rejects invalid loaded policies just as the live manager does', () => {
  const rule = policy({ errorRate: 0.1, minRequests: 1, within: '1m' })
  const saved = JSON.parse(JSON.stringify(rule))
  saved.rules[0].when.errorRate = 1e-14
  assert.throws(() => evaluate({ saved }, rows(1, 0), 100, true), /basis-point/)
})
