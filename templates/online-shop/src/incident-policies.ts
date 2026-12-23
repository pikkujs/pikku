import { defineIncidentPolicy, evaluateIncidents } from '@pikku/core/incidents'

// @snippet start incidentPolicy
export const rapidFailures = defineIncidentPolicy({
  name: 'Rapid failures',
  description: 'Open an incident for ten failures in thirty seconds.',
  rules: [
    {
      id: 'burst',
      when: { errors: 10, within: '30s' },
      action: 'incident',
      severity: 'high',
    },
  ],
})
export const previewFailures = () =>
  evaluateIncidents({ rapidFailures }, [{ at: 0, outcome: 'fault' }], 0, true)
// @snippet end incidentPolicy

import {
  IncidentManager,
  MemoryIncidentStore,
  IncidentSinks,
} from '@pikku/core/incidents'
// @snippet start incidentManager
export const exampleCheckoutIncidents = () =>
  new IncidentManager(new MemoryIncidentStore(), {
    scope: { organizationId: 'example', projectId: 'shop', stageId: 'local' },
    subject: 'checkout',
    policies: { rapidFailures },
    policyVersion: '1',
    sinks: new IncidentSinks(),
  })
// @snippet end incidentManager

import { z } from 'zod'
import { defineIssue } from '@pikku/core/incidents'
// @snippet start warehouseIssue
export const outOfStock = defineIssue({
  name: 'Product out of stock',
  description: 'A warehouse has no stock left for this product.',
  input: z.object({ sku: z.string() }),
  key: ['sku'],
  recovery: { kind: 'snapshot', healthyChecks: 2 },
})
// @snippet end warehouseIssue

import { createIncidentHost } from '@pikku/core/incidents'
// @snippet start incidentHost
export const exampleIncidentHost = (assignedUser: string) => {
  const checkout = exampleCheckoutIncidents()
  return createIncidentHost(
    async () => [checkout],
    async (scope, access, session) =>
      scope.organizationId === session.orgId &&
      assignedUser === session.userId &&
      access === 'incidents:read'
  )
}
// @snippet end incidentHost
