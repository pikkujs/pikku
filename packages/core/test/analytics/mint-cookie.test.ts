import { describe, test } from 'node:test'
import * as assert from 'node:assert'
import { PikkuFetchHTTPResponse } from '../../src/wirings/http/pikku-fetch-http-response.js'
import { mintCookie, randomDigits } from '../../src/analytics/mint-cookie.js'

const wireWith = (
  cookies: Record<string, string> = {},
  withResponse = true
) => {
  const written: Array<{ name: string; value: string }> = []
  const wire = {
    http: {
      request: { cookie: (name: string) => cookies[name] ?? null },
      ...(withResponse
        ? {
            response: {
              cookie: (name: string, value: string) => {
                written.push({ name, value })
              },
            },
          }
        : {}),
    },
  } as any
  return { wire, written }
}

const cookie = { path: '/' }

describe('mintCookie', () => {
  test('returns the existing cookie without writing one', () => {
    const { wire, written } = wireWith({ pikku_aid: 'already' })

    assert.equal(
      mintCookie(wire, 'pikku_aid', { cookie }, () => 'fresh'),
      'already'
    )
    assert.equal(written.length, 0)
  })

  test('mints and sets one when absent', () => {
    const { wire, written } = wireWith()

    assert.equal(
      mintCookie(wire, 'pikku_aid', { cookie }, () => 'fresh'),
      'fresh'
    )
    assert.deepEqual(written, [{ name: 'pikku_aid', value: 'fresh' }])
  })

  test('mints once per wire, so one visitor is not two people', () => {
    const { wire, written } = wireWith()
    let calls = 0
    const mint = () => `id-${++calls}`

    const first = mintCookie(wire, 'pikku_aid', { cookie }, mint)
    const second = mintCookie(wire, 'pikku_aid', { cookie }, mint)

    assert.equal(first, 'id-1')
    assert.equal(second, 'id-1')
    assert.equal(written.length, 1)
  })

  test('writes nothing where there is no response to write it on', () => {
    const { wire } = wireWith({}, false)

    assert.equal(
      mintCookie(wire, 'pikku_aid', { cookie }, () => 'fresh'),
      undefined
    )
  })

  test('a committed response can read cookies but cannot mint a new identifier', () => {
    const { wire } = wireWith({ returning: 'existing' })
    const response = new PikkuFetchHTTPResponse()
    wire.http.response = response
    const mint = () =>
      assert.fail('an identifier would never reach this browser')
    mintCookie(wire, 'first', { cookie }, () => 'saved')
    const sent = response.toResponse()
    assert.equal(mintCookie(wire, 'returning', { cookie }, mint), 'existing')
    assert.equal(mintCookie(wire, 'first', { cookie }, mint), 'saved')
    assert.equal(mintCookie(wire, 'late', { cookie }, mint), undefined)
    assert.equal(
      mintCookie(wire, 'returning', { cookie, overwrite: true }, mint),
      undefined
    )
    assert.deepEqual(sent.headers.getSetCookie(), ['first=saved; Path=/'])
  })

  test('refuses to store before consent, which is the act consent governs', () => {
    const { wire, written } = wireWith()

    const value = mintCookie(
      wire,
      'pikku_aid',
      { cookie, requires: ['analytics'], consent: {} },
      () => 'fresh'
    )

    assert.equal(value, undefined)
    assert.equal(written.length, 0)
  })

  test('requires every purpose, not any of them', () => {
    const { wire } = wireWith()

    assert.equal(
      mintCookie(
        wire,
        '_fbp',
        { cookie, requires: ['ads', 'adUserData'], consent: { ads: true } },
        () => 'fresh'
      ),
      undefined
    )
  })

  test('mints once every required purpose is granted', () => {
    const { wire } = wireWith()

    assert.equal(
      mintCookie(
        wire,
        '_fbp',
        { cookie, requires: ['ads'], consent: { ads: true } },
        () => 'fresh'
      ),
      'fresh'
    )
  })

  test('replaces a stored value when the request carries a newer one', () => {
    const { wire, written } = wireWith({ _fbc: 'fb.1.old.click' })

    const value = mintCookie(
      wire,
      '_fbc',
      { cookie, overwrite: true },
      () => 'fb.1.new.click'
    )

    assert.equal(value, 'fb.1.new.click')
    assert.deepEqual(written, [{ name: '_fbc', value: 'fb.1.new.click' }])
  })

  test('reads an existing cookie even where consent is absent', () => {
    const { wire } = wireWith({ _fbp: 'already' })

    assert.equal(
      mintCookie(
        wire,
        '_fbp',
        { cookie, requires: ['ads'], consent: {} },
        () => 'fresh'
      ),
      'already'
    )
  })
})

describe('randomDigits', () => {
  test('produces the requested number of digits', () => {
    const digits = randomDigits(10)

    assert.equal(digits.length, 10)
    assert.match(digits, /^\d{10}$/)
  })
})
