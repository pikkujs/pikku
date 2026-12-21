import type { PikkuSchema } from './pikku-schema.types.js'

export const incidentsSchema = {
  name: 'incidents',
  ownedBy: ['incidentHost'],
  tables: {
    pikkuIncidentGroup: {
      columns: {
        groupId: { type: 'key', primaryKey: true },
        revision: {
          type: 'bigint',
          required: true,
          security: 'private',
        },
        snapshot: { type: 'text', required: true, security: 'pii' },
      },
    },
  },
} satisfies PikkuSchema
