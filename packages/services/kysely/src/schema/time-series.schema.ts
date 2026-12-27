import type { PikkuSchema } from './pikku-schema.types.js'

const namespace = ['name', 'scope', 'series']

export const timeSeriesSchema: PikkuSchema = {
  name: 'time-series',
  ownedBy: ['timeSeries'],
  tables: {
    pikkuTimeSeries: {
      columns: {
        name: { type: 'key', required: true },
        scope: { type: 'key', required: true },
        series: { type: 'key', required: true },
        at: { type: 'bigint', required: true },
        id: { type: 'key', required: true, security: 'private' },
        numberValue: { type: 'double', security: 'private' },
        textValue: { type: 'text', security: 'private' },
      },
      primaryKey: [...namespace, 'id'],
      indexes: [
        {
          name: 'idx_pikku_time_series_order',
          columns: [...namespace, 'at', 'id'],
        },
      ],
    },
  },
}
