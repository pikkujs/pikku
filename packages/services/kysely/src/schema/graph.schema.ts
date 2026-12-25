import type { PikkuSchema } from './pikku-schema.types.js'

const namespace = ['graph', 'scope', 'relation', 'fromType', 'toType']

const endpoints = {
  graph: { type: 'key', required: true },
  scope: { type: 'key', required: true },
  relation: { type: 'key', required: true },
  fromType: { type: 'key', required: true },
  toType: { type: 'key', required: true },
  sourceId: { type: 'key', required: true, security: 'private' },
  targetId: { type: 'key', required: true, security: 'private' },
} as const

const historyLookup = ['validAt', 'recordedAt', 'connected', 'due']

export const graphSchema: PikkuSchema = {
  name: 'graph',
  ownedBy: ['graph'],
  tables: {
    pikkuGraphEdges: {
      columns: endpoints,
      primaryKey: [...namespace, 'sourceId', 'targetId'],
      indexes: [
        {
          name: 'idx_pikku_graph_edges_incoming',
          columns: [...namespace, 'targetId', 'sourceId'],
        },
      ],
    },
    pikkuGraphHistory: {
      columns: {
        ...endpoints,
        revision: { type: 'integer', required: true },
        validAt: { type: 'bigint', required: true },
        recordedAt: { type: 'bigint', required: true },
        connected: { type: 'integer', required: true },
        due: { type: 'integer', required: true },
      },
      primaryKey: [...namespace, 'sourceId', 'targetId', 'revision'],
      indexes: [
        {
          name: 'idx_pikku_graph_history_outgoing',
          columns: [...namespace, 'sourceId', 'targetId', ...historyLookup],
        },
        {
          name: 'idx_pikku_graph_history_incoming',
          columns: [...namespace, 'targetId', 'sourceId', ...historyLookup],
        },
      ],
    },
  },
}
