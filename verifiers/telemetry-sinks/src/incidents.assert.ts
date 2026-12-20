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

import { readFile } from 'node:fs/promises'
import { rapidFailures as exportedPolicy } from './policies.js'
test('inspection follows an alias and records the defining export and literal policy', async () => {
  const functions = JSON.parse(
    await readFile(
      new URL(
        '../.pikku/function/pikku-functions-meta-verbose.gen.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  assert.deepEqual(functions.checkout.incidentPolicy, {
    rapidFailures: exportedPolicy,
  })
})

import type { ScopeId } from '../.pikku/scopes/pikku-scopes.gen.js'
import type { SystemRoleName } from '../.pikku/scopes/pikku-roles.gen.js'

test('scaffold emits scoped RPCs and explicit read-only MCP tools', async () => {
  const functions = JSON.parse(
    await readFile(
      new URL(
        '../.pikku/function/pikku-functions-meta-verbose.gen.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  const roles = JSON.parse(
    await readFile(
      new URL('../.pikku/scopes/pikku-roles-meta.gen.json', import.meta.url),
      'utf8'
    )
  )
  const scope: ScopeId = 'pikku:incidents:read'
  const role: SystemRoleName = 'pikkuIncidentViewer'
  assert.deepEqual(functions.getIncident.scopes, [scope])
  assert.equal(functions.getIncident.permissions[0].name, 'canGetIncident')
  assert.deepEqual(roles[role].scopes, ['pikku:issues:read', scope])
  assert.equal(functions.getIncident.mcp, true)
  assert.equal(functions.resolveIncident.mcp, undefined)
  assert.equal(functions.pikkuDispatchIncident.expose, undefined)
  assert.deepEqual(functions.resolveIncident.scopes, [
    'pikku:incidents:respond',
  ])
})
