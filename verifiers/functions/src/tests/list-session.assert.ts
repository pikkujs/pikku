import assert from 'node:assert/strict'
import { before, test } from 'node:test'

import '../../.pikku/pikku-bootstrap.gen.js'
import { fetch } from '@pikku/core/http'
import { createConfig, createSingletonServices } from '../services.js'

const anonymous = (rpcName: string) =>
  fetch(
    new Request('http://localhost/exposed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rpcName }),
    })
  )

before(async () => {
  await createSingletonServices(await createConfig())
})

test('an exposed list function refuses a caller with no session', async () => {
  assert.equal((await anonymous('listItems')).status, 401)
})

test('an exposed list function with auth: false answers one', async () => {
  const response = await anonymous('listPublicItems')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { rows: [], nextCursor: null })
})
