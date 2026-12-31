import type { PikkuSchema } from './pikku-schema.types.js'

// knowledge: decisions/runtime-status-tables-are-a-separate-schema-the-store-tolerates-missing.md
/**
 * What the in-process trigger runner and messaging runner last saw: one row per
 * listener source and one per messaging registration. A separate schema from
 * `trigger-source` so an app upgrading before it has migrated keeps its
 * trigger source store working, and only loses the status.
 */
export const runtimeStatusSchema: PikkuSchema = {
  name: 'runtime-status',
  ownedBy: ['triggerSourceStore'],
  tables: {
    pikkuListenerStatus: {
      columns: {
        name: { type: 'key', primaryKey: true },
        state: { type: 'text', required: true },
        startedAt: { type: 'timestamptz' },
        lastFiredAt: { type: 'timestamptz' },
        errorAt: { type: 'timestamptz' },
        errorMessage: { type: 'text' },
      },
    },
    pikkuMessagingStatus: {
      columns: {
        name: { type: 'key', primaryKey: true },
        verifiedAt: { type: 'timestamptz' },
        lastMessageAt: { type: 'timestamptz' },
        rejectedAt: { type: 'timestamptz' },
        rejectedReason: { type: 'text' },
      },
    },
  },
}
