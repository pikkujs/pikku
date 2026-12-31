import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  isProviderNetwork,
  MAX_NETWORK_TRIES,
  networkWaitMs,
  providerRefusalOf,
} from '../../src/engine/provider-limit.js'

describe('a provider that cannot be reached', () => {
  test('is told by the error text of a failed run, as seen overnight', () => {
    for (const text of [
      'fetch failed: getaddrinfo ENOTFOUND chatgpt.com',
      'fetch failed: Connect Timeout Error (attempted addresses: 104.18.32.47:443, 172.64.155.209:443, timeout: 10000ms) (UND_ERR_CONNECT_TIMEOUT)',
      'WebSocket error',
      'read ECONNRESET',
      'getaddrinfo EAI_AGAIN api.openai.com',
      'Connection error.',
      'Request timed out',
      'TypeError: terminated',
      'SocketError: other side closed',
      'UND_ERR_BODY_TIMEOUT',
      'UND_ERR_CLOSED',
      'connect EHOSTUNREACH 10.0.0.1:443',
      'write EPIPE',
      'read ECONNABORTED',
    ])
      assert.ok(isProviderNetwork(text), text)
  })

  test('is not a limit, a login or ordinary failure', () => {
    for (const text of [
      'it broke',
      'You have hit your usage limit. Try again in 1 s.',
      '401 unauthorized',
      'TypeError: x is not a function',
    ])
      assert.ok(!isProviderNetwork(text), text)
    assert.equal(
      providerRefusalOf('fetch failed: getaddrinfo ENOTFOUND chatgpt.com'),
      undefined
    )
    // A refusal the provider did state wins over the network words around it.
    assert.equal(
      providerRefusalOf('fetch failed: 401 unauthorized'),
      'provider-auth'
    )
  })

  test('is not what a person has to fix, however it is worded', () => {
    for (const text of [
      'fetch failed: SELF_SIGNED_CERT_IN_CHAIN',
      'fetch failed: unable to verify the first certificate (UNABLE_TO_VERIFY_LEAF_SIGNATURE)',
      'fetch failed: CERT_HAS_EXPIRED',
      'fetch failed: ERR_TLS_CERT_ALTNAME_INVALID',
      'Connection error: self-signed certificate',
      'the process was terminated by the user',
    ])
      assert.ok(!isProviderNetwork(text), text)
  })

  test('is tried again later each time, up to half an hour, a few hours in all', () => {
    assert.deepEqual(
      [1, 2, 3, 4, 5, 6].map((tries) => networkWaitMs(tries, 120_000) / 60_000),
      [2, 4, 8, 16, 30, 30]
    )
    assert.equal(MAX_NETWORK_TRIES, 8)
  })
})
