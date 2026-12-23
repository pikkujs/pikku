import type { PikkuSchema } from './pikku-schema.types.js'

export const aiGatewaySchema: PikkuSchema = {
  name: 'ai-gateway',
  ownedBy: ['aiGatewayService'],
  tables: {
    aiGatewayModelAssignments: {
      columns: {
        namespace: { type: 'key', required: true },
        alias: { type: 'key', required: true },
        target: { type: 'text', required: true },
        revision: { type: 'integer', required: true },
        updatedBy: { type: 'text' },
      },
      primaryKey: ['namespace', 'alias'],
    },
  },
}

export const aiGatewayUsageSchema: PikkuSchema = {
  name: 'ai-gateway-usage',
  ownedBy: ['aiGatewayUsageService'],
  tables: {
    aiGatewayUsage: {
      columns: {
        id: { type: 'uuid', primaryKey: true },
        payload: { type: 'text', required: true },
        receivedAt: {
          type: 'timestamptz',
          required: true,
          default: { now: true },
        },
      },
    },
  },
}
