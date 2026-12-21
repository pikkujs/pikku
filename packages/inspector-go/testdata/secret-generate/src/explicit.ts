import { z } from 'zod'
import { defineSecret } from '@pikku/core/secret'

const ownSchema = z.string()

// A key that says it is NOT filled in by the host: the inspector keeps the explicit `false`.
export const notSupplied = defineSecret({
  name: 'OWN_KEY',
  displayName: 'Own key',
  secretId: 'own-key',
  schema: ownSchema,
  hostProvided: false,
})
