import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { serializeVirtualUsersMeta } from './serialize-virtual-users.js'

const guest = {
  id: 'guest',
  name: 'Guest',
  email: 'guest@virtualuser.invalid',
  runnable: true,
} as any

describe('serializeVirtualUsersMeta', () => {
  const source = serializeVirtualUsersMeta(
    { guest },
    {
      staging: { apiUrl: 'https://staging.example.com' } as any,
      prod: { production: true, apiUrl: 'https://example.com' } as any,
    },
    true
  )

  test('registers the declarations in runtime state', () => {
    assert.match(source, /pikkuState\(null, 'virtualUsers', 'meta', \{/)
    assert.match(source, /"email": "guest@virtualuser\.invalid"/)
  })

  test('carries only the production flag of each environment', () => {
    assert.match(source, /"prod": \{\s*"production": true\s*\}/)
    assert.match(source, /"staging": \{\}/)
    assert.doesNotMatch(source, /example\.com/)
  })

  test('says whether the scaffold wires the run worker', () => {
    assert.match(source, /runWorker: true,/)
    assert.match(serializeVirtualUsersMeta({}), /runWorker: false,/)
  })

  test('loads no virtual-user runtime', () => {
    assert.doesNotMatch(source, /@pikku\/core\/virtual-user/)
  })
})
