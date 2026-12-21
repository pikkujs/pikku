import type { PikkuSchema } from './pikku-schema.types.js'

export const messagingSchema = {
  name: 'messaging',
  ownedBy: ['messagingHost'],
  tables: {
    pikkuMessaging: {
      columns: {
        partitionKey: { type: 'key', required: true },
        recordId: { type: 'key', required: true },
        revision: {
          type: 'bigint',
          required: true,
          security: 'private',
        },
        value: { type: 'text', required: true, security: 'pii' },
        createdAt: {
          type: 'bigint',
          required: true,
          security: 'private',
        },
        dueAt: { type: 'bigint', security: 'private' },
      },
      primaryKey: ['partitionKey', 'recordId'],
      indexes: [
        { name: 'idx_pikku_messaging_due', columns: ['partitionKey', 'dueAt'] },
        {
          name: 'idx_pikku_messaging_recent',
          columns: ['partitionKey', 'createdAt'],
        },
      ],
    },
  },
} satisfies PikkuSchema
