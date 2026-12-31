import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  RemoteAddonAuthError,
  resolveRemoteAddonToken,
} from '../../../src/wirings/addon/remote-addon-auth.js'

const resolve = (credential: unknown) =>
  resolveRemoteAddonToken(
    { credentialId: 'registry' },
    {} as never,
    { getCredential: async () => credential } as never,
    'registry'
  )

describe('resolveRemoteAddonToken', () => {
  test('sends a text credential as it is', async () => {
    assert.equal(await resolve('token'), 'token')
    assert.equal(await resolve(12345), '12345')
  })

  test('refuses a credential that is not text, without printing it', async () => {
    await assert.rejects(
      resolve({ accessToken: 'hidden' }),
      (error: Error) =>
        error instanceof RemoteAddonAuthError &&
        /must be text/.test(error.message) &&
        !error.message.includes('hidden')
    )
  })
})
