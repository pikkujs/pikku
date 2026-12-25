import type { PikkuSchema } from './pikku-schema.types.js'

const namespace = ['graph', 'scope', 'relation', 'fromType', 'toType']

export const graphSchema: PikkuSchema = {
  name: 'graph',
  ownedBy: ['graph'],
  tables: {
    pikkuGraphEdges: {
      columns: {
        graph: { type: 'key', required: true },
        scope: { type: 'key', required: true },
        relation: { type: 'key', required: true },
        fromType: { type: 'key', required: true },
        toType: { type: 'key', required: true },
        sourceId: { type: 'key', required: true, security: 'private' },
        targetId: { type: 'key', required: true, security: 'private' },
      },
      primaryKey: [...namespace, 'sourceId', 'targetId'],
      indexes: [
        {
          name: 'idx_pikku_graph_edges_incoming',
          columns: [...namespace, 'targetId', 'sourceId'],
        },
      ],
    },
  },
}
