import type { PikkuSchema } from './pikku-schema.types.js'

export const loroSchema: PikkuSchema = {
  name: 'loro',
  ownedBy: ['loro'],
  tables: {
    pikkuLoroUpdates: {
      columns: {
        collection: { type: 'key', required: true },
        documentId: { type: 'key', required: true },
        version: { type: 'integer', required: true },
        author: { type: 'text', required: true, security: 'private' },
        payload: { type: 'text', required: true, security: 'private' },
        metadata: { type: 'text', security: 'private' },
        snapshotKey: { type: 'text', security: 'private' },
        createdAt: {
          type: 'timestamp',
          required: true,
          default: { now: true },
        },
      },
      primaryKey: ['collection', 'documentId', 'version'],
    },
  },
}
