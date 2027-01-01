import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PikkuFetchHTTPRequest } from '@pikku/core/http'
import { createAuthHandler, REMOTE_ADDRESS_HEADER } from './auth-handler.js'

const seenBy = async (remoteAddress: string | undefined) => {
  let seen: string | null = null
  const services = {
    auth: async () => ({
      handler: async (request: Request) => {
        seen = request.headers.get(REMOTE_ADDRESS_HEADER)
        return new Response('ok')
      },
    }),
  }
  const request = new PikkuFetchHTTPRequest(
    new Request('http://localhost/api/auth/get-session', {
      headers: { [REMOTE_ADDRESS_HEADER]: '203.0.113.9' },
    }),
    { remoteAddress }
  )
  await createAuthHandler().func(services as any, {}, {
    http: { request },
  } as any)
  return seen
}

test('better-auth is told the connection address, never the one the caller claims', async () => {
  assert.equal(await seenBy('10.0.0.7'), '10.0.0.7')
  assert.equal(await seenBy(undefined), null)
})
