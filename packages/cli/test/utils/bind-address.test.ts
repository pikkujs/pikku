import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isLoopbackHost,
  resolveBindHost,
  urlHostFor,
} from '../../src/utils/bind-address.js'

describe('bind address', () => {
  test('only loopback addresses are unreachable from outside', () => {
    for (const host of ['127.0.0.1', '127.0.0.2', 'localhost', '::1']) {
      assert.ok(isLoopbackHost(host), host)
    }
    for (const host of ['0.0.0.0', '::', '192.168.1.5', '127.dev.test']) {
      assert.ok(!isLoopbackHost(host), host)
    }
  })

  test('an empty --host is refused rather than bound', () => {
    assert.equal(resolveBindHost(undefined), '127.0.0.1')
    assert.equal(resolveBindHost('0.0.0.0'), '0.0.0.0')
    assert.throws(() => resolveBindHost(''), /--host needs an address/)
  })

  test('local callers dial an address the server answers on', () => {
    for (const host of ['127.0.0.1', 'localhost', '0.0.0.0', '::']) {
      assert.equal(urlHostFor(host), 'localhost', host)
    }
    assert.equal(urlHostFor('192.168.1.5'), '192.168.1.5')
    assert.equal(urlHostFor('::1'), '[::1]')
  })
})
