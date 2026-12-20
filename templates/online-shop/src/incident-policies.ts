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
