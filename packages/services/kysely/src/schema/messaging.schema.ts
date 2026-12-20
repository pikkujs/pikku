import type { PikkuSchema } from './pikku-schema.types.js'

export const messagingSchema: PikkuSchema = {
  name: 'messaging',
  ownedBy: ['messagingHost'],
  tables: {
    pikkuMessaging: {
      columns: {
        partitionKey: { type: 'key', required: true },
        recordId: { type: 'key', required: true },
        revision: { type: 'bigint', required: true },
        value: { type: 'text', required: true },
        createdAt: { type: 'bigint', required: true },
        dueAt: { type: 'bigint' },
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
}
