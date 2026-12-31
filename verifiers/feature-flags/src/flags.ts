import { defineFeatureFlags } from '#pikku/scopes'

defineFeatureFlags({
  sandboxes: {
    description: 'The sandbox workspace',
    anyOf: ['sandboxes:read', 'sandboxes:admin'],
  },
  toString: { description: 'A flag whose name is also an Object method' },
  nightlyReindex: {
    description: 'The nightly reindex job — a kill switch with no audience',
  },
})
