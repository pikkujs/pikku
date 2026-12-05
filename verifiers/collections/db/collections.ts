import { defineCollections } from '@pikku/core/collections'
import type { tables } from './tables.js'

export const collections = defineCollections<typeof tables>()({
  therapist: {
    label: 'Therapists',
    title: 'name',
    list: { columns: ['name'], search: ['name'] },
    edit: { name: true },
    create: true,
  },
  note: {
    label: 'Notes',
    title: 'body',
    list: { columns: ['body'] },
    edit: { body: true, therapistId: 'relation' },
    create: true,
  },
  // Only read: its references have no `edit` entry.
  booking: {
    label: 'Bookings',
    title: 'label',
    list: { columns: ['label', 'therapistId'] },
    detail: ['roomId'],
  },
})
