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
      },
    },
    pikkuIncidentEntry: {
      columns: {
        groupId: {
          type: 'key',
          required: true,
          references: 'pikkuIncidentGroup.groupId',
          onDelete: 'cascade',
        },
        kind: { type: 'key', required: true, security: 'private' },
        position: { type: 'bigint', required: true, security: 'private' },
        value: { type: 'text', required: true, security: 'pii' },
      },
      primaryKey: ['groupId', 'kind', 'position'],
    },
  },
} satisfies PikkuSchema
