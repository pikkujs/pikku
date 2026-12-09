import type { PikkuSchema } from './pikku-schema.types.js'

export const attentionSchema: PikkuSchema = {
  name: 'attention',
  ownedBy: ['attentionResults'],
  tables: {
    pikkuAttention: {
      columns: {
        widget: { type: 'key', required: true },
        projectKey: { type: 'key', required: true },
        // Null until the first check: the row only says the project asked.
        status: { type: 'text' },
        // JSON text, so it reads the same on every dialect.
        score: { type: 'text' },
        error: { type: 'text' },
        updatedAt: { type: 'bigint' },
      },
      primaryKey: ['widget', 'projectKey'],
      indexes: [
        { name: 'idx_pikku_attention_project_key', columns: ['projectKey'] },
      ],
    },
  },
}
