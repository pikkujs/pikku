import { defineTables } from '@pikku/core/db'

export const tables = defineTables({
  therapist: {
    columns: {
      id: { type: 'key', primaryKey: true },
      name: { type: 'text', required: true },
    },
  },
  room: {
    columns: {
      id: { type: 'key', primaryKey: true },
    },
  },
  note: {
    columns: {
      id: { type: 'key', primaryKey: true },
      body: { type: 'text', required: true },
      therapistId: { type: 'key', references: 'therapist.id' },
    },
  },
  booking: {
    columns: {
      id: { type: 'key', primaryKey: true },
      label: { type: 'text', required: true },
      therapistId: { type: 'key', references: 'therapist.id', required: true },
      roomId: { type: 'key', references: 'room.id' },
    },
  },
})
