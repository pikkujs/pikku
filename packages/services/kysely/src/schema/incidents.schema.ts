import type { PikkuSchema } from './pikku-schema.types.js'

export const incidentsSchema: PikkuSchema = {
  name: 'incidents',
  ownedBy: ['incidentHost'],
  tables: {
    pikkuIncidentGroup: {
      columns: {
        groupId: { type: 'key', primaryKey: true },
        revision: { type: 'bigint', required: true },
        snapshot: { type: 'text', required: true },
      },
    },
  },
}
