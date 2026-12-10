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
    const body = await response.json()
    assert.match(body.reference, /^ref-\d+$/)
    assert.deepEqual(
      { ...body, reference: undefined },
      {
        nights: 3,
        requested: '2026-01-01T00:00:00.000Z',
        cots: 1,
        reference: undefined,
      }
    )
  })

  test('a key the strict schema does not declare is refused, at any depth', async () => {
    const send = (body: Record<string, unknown>) =>
      fetch(
        new Request('http://localhost/input-schema/book', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            starts: '2026-01-02T00:00:00.000Z',
            stay: { ends: '2026-01-05T00:00:00.000Z' },
            requested: '2026-01-01T00:00:00.000Z',
            extras: {},
            guests: 2,
            ...body,
          }),
        })
      )
    assert.equal((await send({})).status, 200)
    assert.equal((await send({ surprise: 1 })).status, 422)
    const nested = await send({
      stay: { ends: '2026-01-05T00:00:00.000Z', x: 1 },
    })
    assert.equal(nested.status, 422)
    assert.match(await nested.text(), /stay/)
  })

  test('a default that is a function runs on every call', async () => {
    const [a, b] = await Promise.all([book(2), book(2)])
    assert.notEqual((await a.json()).reference, (await b.json()).reference)
  })

  test('text from a query string is read as the schema says', async () => {
    const ok = await fetch(
      new Request('http://localhost/input-schema/count?n=21')
    )
    assert.deepEqual(await ok.json(), { doubled: 42 })
    const refused = await fetch(
      new Request('http://localhost/input-schema/count?n=21&plain=3')
    )
    assert.equal(refused.status, 422)
    assert.match(await refused.text(), /plain/)
  })

  test('a refinement the JSON Schema cannot express is enforced', async () => {
    const response = await book(3)
    assert.equal(response.status, 422)
    assert.match(await response.text(), /guests must be even/)
  })
})
