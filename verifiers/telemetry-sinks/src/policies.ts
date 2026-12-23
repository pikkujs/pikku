import { defineIncidentPolicy as policy } from '@pikku/core/incidents'
export const rapidFailures = policy({
  name: 'Rapid failures',
  description: 'Escalate repeated failures.',
  rules: [
    {
      id: 'burst',
      when: { errors: 10, within: '30s' },
      action: 'incident',
      severity: 'high',
    },
  ],
})
