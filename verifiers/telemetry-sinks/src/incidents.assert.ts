import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defineIncidentPolicy, evaluateIncidents } from '@pikku/core/incidents'

const rapidFailures = defineIncidentPolicy({
  name: 'Rapid failures',
  description: 'Detect repeated failures.',
  rules: [
    {
      id: 'investigate',
      when: { errors: 5, within: '10m' },
      action: 'investigate',
    },
    {
      id: 'burst',
      when: { errors: 10, within: '30s' },
      action: 'incident',
      severity: 'high',
    },
  ],
})
test('checkout reaches emergency without an investigator or an open dashboard', () => {
  const samples = Array.from({ length: 10 }, (_, i) => ({
    at: 1000 * i,
    outcome: 'fault' as const,
  }))
  const decide = (count: number) =>
    evaluateIncidents({ rapidFailures }, samples.slice(0, count), 9000, true)
  assert.equal(decide(1).action, 'monitor')
  assert.equal(decide(5).action, 'investigate')
  assert.equal(decide(10).action, 'incident')
  assert.equal(decide(10).severity, 'high')
})
