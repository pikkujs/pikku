import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'

import '../../../.pikku/pikku-bootstrap.gen.js'
import { fetch } from '@pikku/core/http'
import { createConfig, createSingletonServices } from '../../services.js'

const book = (guests: number) =>
  fetch(
    new Request('http://localhost/input-schema/book', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        starts: '2026-01-02T00:00:00.000Z',
        stay: { ends: '2026-01-05T00:00:00.000Z' },
        requested: '2026-01-01T00:00:00.000Z',
        extras: {},
        guests,
      }),
    })
  )

before(async () => {
  const config = await createConfig()
  await createSingletonServices(config)
})

describe('input schema verifier', () => {
  test('date strings reach a function as what its schema declares', async () => {
    const response = await book(2)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      nights: 3,
      requested: '2026-01-01T00:00:00.000Z',
      cots: 1,
    })
  })

  test('a refinement the JSON Schema cannot express is enforced', async () => {
    const response = await book(3)
    assert.equal(response.status, 422)
    assert.match(await response.text(), /guests must be even/)
  })
})
