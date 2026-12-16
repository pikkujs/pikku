import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { createContentSigningJWT } from '../../src/services/local-content.js'

const key = () => randomBytes(32).toString('base64url')
const ttl = { value: 1, unit: 'minute' } as const

test('content keys must be strings with at least 32 non-padding characters', () => {
  for (const value of [
    '',
    'short',
    ' '.repeat(32),
    'a'.repeat(31),
    null,
    123,
  ]) {
    assert.throws(
      () => createContentSigningJWT(value as string),
      /PIKKU_CONTENT_SIGNING_KEY/
    )
  }
})

test('restarting keeps signatures valid and rotation invalidates them', async () => {
  const secret = key()
  const claims = { path: '/files/test' }
  const token = await createContentSigningJWT(secret).encode(ttl, claims)
  assert.deepEqual(await createContentSigningJWT(secret).decode(token), claims)
  await assert.rejects(createContentSigningJWT(key()).decode(token))
})

test('the signer rejects expired and malformed envelopes using the caller error', async () => {
  const jwt = createContentSigningJWT(key())
  const token = await jwt.encode(ttl, {})
  const expired = await jwt.encode({ value: -1, unit: 'second' }, {})
  const error = new Error('invalid')
  for (const bad of [
    expired,
    '',
    'unsigned',
    token + '.',
    token + '.extra',
    token.slice(1),
  ]) {
    await assert.rejects(jwt.decode(bad, error), (err) => err === error)
  }
})
