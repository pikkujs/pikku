import type { PikkuSchema } from './pikku-schema.types.js'

export const cacheSchema: PikkuSchema = {
  name: 'cache',
  ownedBy: ['cache'],
  tables: {
    pikkuCache: {
      columns: {
        key: { type: 'key', primaryKey: true },
        // JSON text rather than `json`: Postgres' `jsonb` would hand a cached
        // string back parsed, and the encoding must read the same on every dialect.
        value: { type: 'text', required: true },
        expiresAt: { type: 'bigint', required: true },
      },
      indexes: [{ name: 'idx_pikku_cache_expires_at', columns: ['expiresAt'] }],
    },
  },
}
