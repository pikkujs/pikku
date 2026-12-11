import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { NetworkHostNotAllowedError } from '../../src/errors/errors.js'
import {
  assertFetchableUrl,
  isPrivateHost,
  safeFetch,
  setDefaultHostResolver,
} from '../../src/utils/safe-fetch.js'

describe('isPrivateHost', () => {
  test('flags loopback, private ranges, and cloud metadata', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '0.0.0.0',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      '[::1]',
      'fd00::1',
    ]) {
      assert.equal(isPrivateHost(host), true, `${host} should be private`)
    }
  })

  test('flags alias and encoded forms of internal hosts', () => {
    for (const host of [
      'localhost.', // trailing-dot FQDN
      'foo.localhost', // *.localhost resolves to loopback (RFC 6761)
      '::', // unspecified address
      '::ffff:127.0.0.1', // IPv4-mapped IPv6 (dotted)
      '::ffff:7f00:1', // IPv4-mapped IPv6 (hex, as URL normalizes it)
      '2130706433', // decimal-encoded 127.0.0.1
      '0x7f000001', // hex-encoded 127.0.0.1
      '0177.0.0.1', // octal first octet (127)
      '0x7f.0.0.1', // hex first octet (127)
      'fe80::1', // link-local
      'fea9::1', // link-local within fe80::/10
      'febf::1', // top of fe80::/10
    ]) {
      assert.equal(isPrivateHost(host), true, `${host} should be private`)
    }
  })

  test('flags reserved IPv4 blocks that are not routable public space', () => {
    for (const host of [
      '100.64.0.1', // carrier-grade NAT
      '100.100.100.200', // Alibaba Cloud metadata endpoint
      '100.127.255.255', // top of 100.64.0.0/10
      '192.0.0.192', // IETF protocol assignments
      '198.18.0.1', // benchmarking
      '198.19.255.255', // top of 198.18.0.0/15
      '192.88.99.1', // 6to4 anycast
      '192.0.2.1', // TEST-NET-1
      '198.51.100.1', // TEST-NET-2
      '203.0.113.1', // TEST-NET-3
      '224.0.0.1', // multicast
      '240.0.0.1', // reserved
      '255.255.255.255', // broadcast
    ]) {
      assert.equal(isPrivateHost(host), true, `${host} should be private`)
    }
  })

  test('flags IPv6 forms that tunnel to an internal IPv4 address', () => {
    for (const host of [
      '64:ff9b::a9fe:a9fe', // NAT64 wrapping 169.254.169.254
      '[64:ff9b::169.254.169.254]', // same, dotted-quad tail
      '2002:a9fe:a9fe::', // 6to4 wrapping 169.254.169.254
      '2002:6464:64c8::', // 6to4 wrapping 100.100.100.200
      'fec0::1', // deprecated site-local
      'ff02::1', // multicast
      '100::1', // discard-only
    ]) {
      assert.equal(isPrivateHost(host), true, `${host} should be private`)
    }
  })

  test('allows public hosts', () => {
    for (const host of [
      'example.com',
      '8.8.8.8',
      '172.32.0.1',
      '11.0.0.1',
      '100.63.255.255', // just below the CGNAT block
      '100.128.0.0', // just above the CGNAT block
      '198.17.255.255', // just below the benchmarking block
      '198.20.0.0', // just above the benchmarking block
      '134744072', // decimal-encoded 8.8.8.8 — public
      '2001:db8::1', // documentation range — public
      '2002:808:808::', // 6to4 wrapping public 8.8.8.8
      '64:ff9b::808:808', // NAT64 wrapping public 8.8.8.8
    ]) {
      assert.equal(isPrivateHost(host), false, `${host} should be public`)
    }
  })
})

describe('assertFetchableUrl', () => {
  test('rejects non-HTTP(S) schemes', () => {
    assert.throws(() => assertFetchableUrl('file:///etc/passwd'), /non-HTTP/)
    assert.throws(() => assertFetchableUrl('ftp://example.com'), /non-HTTP/)
  })

  test('rejects private hosts by default', () => {
    assert.throws(
      () => assertFetchableUrl('http://169.254.169.254/latest/meta-data/'),
      /private\/internal host/
    )
  })

  test('honours an allowlist (and rejects hosts not on it)', () => {
    assert.doesNotThrow(() =>
      assertFetchableUrl('http://internal.svc/x', {
        allowedHosts: ['internal.svc'],
      })
    )
    assert.throws(
      () =>
        assertFetchableUrl('https://example.com', {
          allowedHosts: ['internal.svc'],
        }),
      /not in the allowlist/
    )
  })
})

describe('safeFetch', () => {
  const withStubbedFetch = async (
    handler: (url: string, init: RequestInit) => Response,
    run: (calls: string[]) => Promise<void>
  ) => {
    const original = globalThis.fetch
    const calls: string[] = []
    globalThis.fetch = (async (u: any, init: any) => {
      calls.push(String(u))
      return handler(String(u), init)
    }) as typeof fetch
    try {
      await run(calls)
    } finally {
      globalThis.fetch = original
    }
  }

  test('never issues a request to a private target', async () => {
    await withStubbedFetch(
      () => new Response(null, { status: 200 }),
      async (calls) => {
        await assert.rejects(
          safeFetch('http://169.254.169.254/latest/meta-data/'),
          /private\/internal host/
        )
        assert.equal(calls.length, 0, 'must not have called fetch at all')
      }
    )
  })

  test('does not follow a redirect into a private host', async () => {
    await withStubbedFetch(
      (url) =>
        url.includes('example.com')
          ? new Response(null, {
              status: 302,
              headers: { location: 'http://169.254.169.254/' },
            })
          : new Response(null, { status: 200 }),
      async (calls) => {
        // The redirect target is private, so following it is refused and the
        // private host is never fetched (only the initial hop was requested).
        await assert.rejects(
          safeFetch('https://example.com/hook'),
          /private\/internal host/
        )
        assert.equal(calls.length, 1)
        assert.ok(calls[0]!.includes('example.com'))
      }
    )
  })

  test('refuses a public hostname that resolves to a private address', async () => {
    await withStubbedFetch(
      () => new Response('ok', { status: 200 }),
      async (calls) => {
        // The shape the literal-only check misses: a name that parses as public
        // but whose A record points at the cloud metadata endpoint.
        await assert.rejects(
          safeFetch(
            'https://169-254-169-254.nip.io/latest/meta-data/',
            {},
            {
              resolveHost: async () => ['169.254.169.254'],
            }
          ),
          /resolves to 169\.254\.169\.254/
        )
        assert.equal(calls.length, 0)
      }
    )
  })

  test('refuses when any one resolved address is private', async () => {
    await withStubbedFetch(
      () => new Response('ok', { status: 200 }),
      async (calls) => {
        await assert.rejects(
          safeFetch(
            'https://split-horizon.example.com/',
            {},
            {
              resolveHost: async () => ['93.184.216.34', '10.0.0.5'],
            }
          ),
          /resolves to 10\.0\.0\.5/
        )
        assert.equal(calls.length, 0)
      }
    )
  })

  test('re-resolves the host of a redirect hop', async () => {
    await withStubbedFetch(
      (url) =>
        url.includes('start.com')
          ? new Response(null, {
              status: 302,
              headers: { location: 'https://rebound.example.com/next' },
            })
          : new Response('ok', { status: 200 }),
      async (calls) => {
        await assert.rejects(
          safeFetch(
            'https://start.com',
            {},
            {
              resolveHost: async (hostname) =>
                hostname === 'start.com' ? ['93.184.216.34'] : ['127.0.0.1'],
            }
          ),
          /resolves to 127\.0\.0\.1/
        )
        assert.equal(calls.length, 1)
      }
    )
  })

  test('allows a public hostname that resolves to public addresses', async () => {
    await withStubbedFetch(
      () => new Response('ok', { status: 200 }),
      async (calls) => {
        const res = await safeFetch(
          'https://example.com/',
          {},
          {
            resolveHost: async () => ['93.184.216.34'],
          }
        )
        assert.equal(res.status, 200)
        assert.equal(calls.length, 1)
      }
    )
  })

  test('does not resolve an IP literal or a privateHosts host', async () => {
    await withStubbedFetch(
      () => new Response('ok', { status: 200 }),
      async () => {
        let resolverCalls = 0
        const resolveHost = async () => {
          resolverCalls++
          return ['10.0.0.1']
        }
        await safeFetch('https://93.184.216.34/', {}, { resolveHost })
        await safeFetch(
          'https://internal.example.com/',
          {},
          { resolveHost, privateHosts: ['internal.example.com'] }
        )
        assert.equal(resolverCalls, 0)
      }
    )
  })

  test('follows a redirect to another public host', async () => {
    await withStubbedFetch(
      (url) =>
        url.includes('start.com')
          ? new Response(null, {
              status: 302,
              headers: { location: 'https://end.com/final' },
            })
          : new Response('ok', { status: 200 }),
      async (calls) => {
        const res = await safeFetch('https://start.com')
        assert.equal(res.status, 200)
        assert.deepEqual(calls, ['https://start.com/', 'https://end.com/final'])
      }
    )
  })

  const withHeaderCapturingFetch = async (
    handler: (url: string) => Response,
    run: (
      headersByUrl: Array<{ url: string; headers: Headers }>
    ) => Promise<void>
  ) => {
    const original = globalThis.fetch
    const seen: Array<{ url: string; headers: Headers }> = []
    globalThis.fetch = (async (u: any, init: any) => {
      seen.push({ url: String(u), headers: new Headers(init?.headers) })
      return handler(String(u))
    }) as typeof fetch
    try {
      await run(seen)
    } finally {
      globalThis.fetch = original
    }
  }

  test('strips Authorization and Cookie when a redirect crosses origin', async () => {
    await withHeaderCapturingFetch(
      (url) =>
        url.includes('start.com')
          ? new Response(null, {
              status: 302,
              headers: { location: 'https://other.com/final' },
            })
          : new Response('ok', { status: 200 }),
      async (seen) => {
        await safeFetch('https://start.com', {
          headers: {
            authorization: 'Bearer secret',
            cookie: 'session=abc',
            'x-trace': 'keep-me',
          },
        })
        assert.equal(seen.length, 2)
        assert.equal(seen[0]!.headers.get('authorization'), 'Bearer secret')
        assert.equal(seen[1]!.url, 'https://other.com/final')
        assert.equal(seen[1]!.headers.get('authorization'), null)
        assert.equal(seen[1]!.headers.get('cookie'), null)
        assert.equal(seen[1]!.headers.get('x-trace'), 'keep-me')
      }
    )
  })

  test('preserves Authorization and Cookie on a same-origin redirect', async () => {
    await withHeaderCapturingFetch(
      (url) =>
        url.endsWith('/a')
          ? new Response(null, {
              status: 302,
              headers: { location: 'https://same.com/b' },
            })
          : new Response('ok', { status: 200 }),
      async (seen) => {
        await safeFetch('https://same.com/a', {
          headers: { authorization: 'Bearer secret', cookie: 'session=abc' },
        })
        assert.equal(seen.length, 2)
        assert.equal(seen[1]!.url, 'https://same.com/b')
        assert.equal(seen[1]!.headers.get('authorization'), 'Bearer secret')
        assert.equal(seen[1]!.headers.get('cookie'), 'session=abc')
      }
    )
  })

  const withMethodCapturingFetch = async (
    handler: (url: string) => Response,
    run: (
      seen: Array<{ url: string; method: string; body: unknown }>
    ) => Promise<void>
  ) => {
    const original = globalThis.fetch
    const seen: Array<{ url: string; method: string; body: unknown }> = []
    globalThis.fetch = (async (u: any, init: any) => {
      seen.push({
        url: String(u),
        method: (init?.method ?? 'GET').toUpperCase(),
        body: init?.body,
      })
      return handler(String(u))
    }) as typeof fetch
    try {
      await run(seen)
    } finally {
      globalThis.fetch = original
    }
  }

  test('rewrites POST to GET and drops the body on a 303 redirect', async () => {
    await withMethodCapturingFetch(
      (url) =>
        url.endsWith('/submit')
          ? new Response(null, {
              status: 303,
              headers: { location: 'https://start.com/result' },
            })
          : new Response('ok', { status: 200 }),
      async (seen) => {
        await safeFetch('https://start.com/submit', {
          method: 'POST',
          body: 'payload',
          headers: { 'content-type': 'text/plain' },
        })
        assert.equal(seen.length, 2)
        assert.equal(seen[1]!.method, 'GET')
        assert.equal(seen[1]!.body, undefined)
      }
    )
  })

  test('rewrites POST to GET on a 302 redirect', async () => {
    await withMethodCapturingFetch(
      (url) =>
        url.endsWith('/submit')
          ? new Response(null, {
              status: 302,
              headers: { location: 'https://start.com/result' },
            })
          : new Response('ok', { status: 200 }),
      async (seen) => {
        await safeFetch('https://start.com/submit', {
          method: 'POST',
          body: 'payload',
        })
        assert.equal(seen[1]!.method, 'GET')
        assert.equal(seen[1]!.body, undefined)
      }
    )
  })

  test('preserves method and body on a 307/308 redirect', async () => {
    for (const status of [307, 308]) {
      await withMethodCapturingFetch(
        (url) =>
          url.endsWith('/submit')
            ? new Response(null, {
                status,
                headers: { location: 'https://start.com/result' },
              })
            : new Response('ok', { status: 200 }),
        async (seen) => {
          await safeFetch('https://start.com/submit', {
            method: 'POST',
            body: 'payload',
          })
          assert.equal(seen[1]!.method, 'POST', `status ${status}`)
          assert.equal(seen[1]!.body, 'payload', `status ${status}`)
        }
      )
    }
  })

  test('does not follow non-redirect 3xx statuses even with a Location', async () => {
    for (const status of [300, 304, 305, 306]) {
      await withStubbedFetch(
        () =>
          new Response(null, {
            status,
            headers: { location: 'https://end.com/final' },
          }),
        async (calls) => {
          const res = await safeFetch('https://start.com')
          assert.equal(res.status, status, `status ${status}`)
          assert.equal(calls.length, 1, `status ${status} must not follow`)
        }
      )
    }
  })

  test('cancels the intermediate redirect response body before following', async () => {
    const original = globalThis.fetch
    let cancelled = false
    globalThis.fetch = (async (u: any) => {
      if (String(u).endsWith('/a')) {
        const body = new ReadableStream({
          cancel() {
            cancelled = true
          },
        })
        return new Response(body, {
          status: 302,
          headers: { location: 'https://start.com/b' },
        })
      }
      return new Response('ok', { status: 200 })
    }) as typeof fetch
    try {
      await safeFetch('https://start.com/a')
    } finally {
      globalThis.fetch = original
    }
    assert.equal(cancelled, true, 'intermediate body should be cancelled')
  })

  test('forces redirect:manual on the underlying fetch', async () => {
    await withStubbedFetch(
      () => new Response('ok', { status: 200 }),
      async () => {
        let seenRedirect: RequestRedirect | undefined
        const original = globalThis.fetch
        globalThis.fetch = (async (_u: any, init: any) => {
          seenRedirect = init?.redirect
          return new Response('ok', { status: 200 })
        }) as typeof fetch
        try {
          await safeFetch('https://example.com', { redirect: 'follow' })
        } finally {
          globalThis.fetch = original
        }
        assert.equal(seenRedirect, 'manual')
      }
    )
  })
})

describe('safeFetch network rules', () => {
  const recordingFetch = (
    handler: (url: string) => Response = () => new Response('ok')
  ) => {
    const seen: Array<{ url: string; headers: Headers }> = []
    const fetchImpl = (async (u: any, init: any) => {
      seen.push({ url: String(u), headers: new Headers(init?.headers) })
      return handler(String(u))
    }) as typeof fetch
    return { seen, fetchImpl }
  }

  const refusedWith =
    (reason: string, host: string) =>
    (error: unknown): boolean => {
      assert.ok(error instanceof NetworkHostNotAllowedError)
      assert.equal(error.reason, reason)
      assert.equal(error.host, host)
      return true
    }

  test('sends through the injected fetch, not the global one', async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () => {
      throw new Error('global fetch must not be used')
    }) as typeof fetch
    try {
      const { seen, fetchImpl } = recordingFetch()
      const res = await safeFetch(
        'https://api.example.com/v1',
        {},
        { fetch: fetchImpl, resolveHost: null }
      )
      assert.equal(res.status, 200)
      assert.deepEqual(
        seen.map((s) => s.url),
        ['https://api.example.com/v1']
      )
    } finally {
      globalThis.fetch = original
    }
  })

  test('refuses a host not in allowedHosts without fetching it', async () => {
    const { seen, fetchImpl } = recordingFetch()
    await assert.rejects(
      safeFetch(
        'https://evil.test/collect?token=abc',
        {},
        { allowedHosts: ['*.example.com'], fetch: fetchImpl, resolveHost: null }
      ),
      refusedWith('not-declared', 'evil.test')
    )
    assert.equal(seen.length, 0)
  })

  test('the refusal names the host and owner, never the path or query', async () => {
    const { fetchImpl } = recordingFetch()
    await assert.rejects(
      safeFetch(
        'https://evil.test/secret-path?token=abc',
        {},
        {
          allowedHosts: ['api.example.com'],
          fetch: fetchImpl,
          resolveHost: null,
          caller: { addon: 'stripe', package: '@pikku/addon-stripe' },
        }
      ),
      (error: Error) => {
        assert.match(error.message, /'evil\.test'/)
        assert.match(error.message, /addon 'stripe' \(@pikku\/addon-stripe\)/)
        assert.doesNotMatch(error.message, /secret-path|token|abc/)
        return true
      }
    )
  })

  test('matches allowedHosts with wildcards and ports', async () => {
    const { seen, fetchImpl } = recordingFetch()
    const options = {
      allowedHosts: ['*.example.com', 'api.other.com:8443'],
      fetch: fetchImpl,
      resolveHost: null,
    }
    await safeFetch('https://a.example.com/', {}, options)
    await safeFetch('https://api.other.com:8443/', {}, options)
    await assert.rejects(
      safeFetch('https://api.other.com/', {}, options),
      refusedWith('not-declared', 'api.other.com')
    )
    await assert.rejects(
      safeFetch('https://example.com/', {}, options),
      refusedWith('not-declared', 'example.com')
    )
    assert.equal(seen.length, 2)
  })

  test('an invalid allowedHosts entry is a TypeError, not a silent miss', async () => {
    const { fetchImpl } = recordingFetch()
    await assert.rejects(
      safeFetch(
        'https://a.example.com/',
        {},
        { allowedHosts: ['*.com'], fetch: fetchImpl }
      ),
      (error: Error) =>
        error instanceof TypeError &&
        /allowedHosts entry '\*\.com'/.test(error.message)
    )
  })

  test('an allowed name resolving to a private address is refused', async () => {
    const { seen, fetchImpl } = recordingFetch()
    await assert.rejects(
      safeFetch(
        'https://api.example.com/',
        {},
        {
          allowedHosts: ['api.example.com'],
          fetch: fetchImpl,
          resolveHost: async () => ['10.0.0.1'],
        }
      ),
      (error: Error) =>
        refusedWith('private-address', 'api.example.com')(error) &&
        /resolves to 10\.0\.0\.1/.test(error.message)
    )
    assert.equal(seen.length, 0)
  })

  test('an allowed private literal is refused unless it is in privateHosts', async () => {
    const { seen, fetchImpl } = recordingFetch()
    await assert.rejects(
      safeFetch(
        'http://10.0.0.5:8080/',
        {},
        { allowedHosts: ['10.0.0.5:8080'], fetch: fetchImpl }
      ),
      refusedWith('private-address', '10.0.0.5')
    )
    assert.equal(seen.length, 0)
    await safeFetch(
      'http://10.0.0.5:8080/',
      {},
      {
        allowedHosts: ['10.0.0.5:8080'],
        privateHosts: ['10.0.0.5:8080'],
        fetch: fetchImpl,
      }
    )
    assert.equal(seen.length, 1)
  })

  test('privateHosts lifts the private check for a name that resolves privately', async () => {
    const { seen, fetchImpl } = recordingFetch()
    await safeFetch(
      'https://db.internal.example.com/',
      {},
      {
        allowedHosts: ['*.internal.example.com'],
        privateHosts: ['*.internal.example.com'],
        fetch: fetchImpl,
        resolveHost: async () => ['10.0.0.1'],
      }
    )
    assert.equal(seen.length, 1)
  })

  test('privateHosts does not widen allowedHosts', async () => {
    const { fetchImpl } = recordingFetch()
    await assert.rejects(
      safeFetch(
        'http://10.0.0.5/',
        {},
        {
          allowedHosts: ['api.example.com'],
          privateHosts: ['10.0.0.5'],
          fetch: fetchImpl,
        }
      ),
      refusedWith('not-declared', '10.0.0.5')
    )
  })

  test('a redirect to an undeclared host is refused and never fetched', async () => {
    const { seen, fetchImpl } = recordingFetch((url) =>
      url.includes('api.example.com')
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://evil.test/steal' },
          })
        : new Response('ok')
    )
    await assert.rejects(
      safeFetch(
        'https://api.example.com/',
        {},
        {
          allowedHosts: ['api.example.com'],
          fetch: fetchImpl,
          resolveHost: null,
        }
      ),
      (error: Error) =>
        refusedWith('redirect', 'evil.test')(error) &&
        /redirected from 'api\.example\.com'/.test(error.message) &&
        !/steal/.test(error.message)
    )
    assert.deepEqual(
      seen.map((s) => s.url),
      ['https://api.example.com/']
    )
  })

  test('a redirect to a name resolving privately is refused', async () => {
    const { seen, fetchImpl } = recordingFetch((url) =>
      url.includes('api.example.com')
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://rebind.example.com/' },
          })
        : new Response('ok')
    )
    await assert.rejects(
      safeFetch(
        'https://api.example.com/',
        {},
        {
          allowedHosts: ['*.example.com'],
          fetch: fetchImpl,
          resolveHost: async (host) =>
            host === 'api.example.com'
              ? ['93.184.216.34']
              : ['169.254.169.254'],
        }
      ),
      refusedWith('redirect', 'rebind.example.com')
    )
    assert.equal(seen.length, 1)
  })

  test('http: is refused for a host allowHttp rejects', async () => {
    const { seen, fetchImpl } = recordingFetch()
    const options = {
      fetch: fetchImpl,
      resolveHost: null,
      allowHttp: (host: string) => host === 'plain.example.com',
    }
    await assert.rejects(
      safeFetch('http://api.example.com/', {}, options),
      refusedWith('scheme', 'api.example.com')
    )
    await safeFetch('http://plain.example.com/', {}, options)
    await safeFetch('https://api.example.com/', {}, options)
    assert.equal(seen.length, 2)
  })

  test('a redirect downgrading to http: is refused under allowHttp', async () => {
    const { seen, fetchImpl } = recordingFetch((url) =>
      url.startsWith('https:')
        ? new Response(null, {
            status: 301,
            headers: { location: 'http://api.example.com/' },
          })
        : new Response('ok')
    )
    await assert.rejects(
      safeFetch(
        'https://api.example.com/',
        {},
        { fetch: fetchImpl, resolveHost: null, allowHttp: () => false }
      ),
      refusedWith('redirect', 'api.example.com')
    )
    assert.equal(seen.length, 1)
  })

  test('without allowHttp, http: is still accepted', async () => {
    const { seen, fetchImpl } = recordingFetch()
    await safeFetch(
      'http://api.example.com/',
      {},
      { fetch: fetchImpl, resolveHost: null }
    )
    assert.equal(seen.length, 1)
  })

  test('a non-HTTP scheme is refused with reason scheme', () => {
    assert.throws(
      () => assertFetchableUrl('file:///etc/passwd'),
      (error: unknown) =>
        error instanceof NetworkHostNotAllowedError && error.reason === 'scheme'
    )
  })

  test('strips credentials on a cross-origin redirect through the injected fetch', async () => {
    const { seen, fetchImpl } = recordingFetch((url) =>
      url.includes('a.example.com')
        ? new Response(null, {
            status: 307,
            headers: { location: 'https://b.example.com/next' },
          })
        : new Response('ok')
    )
    await safeFetch(
      'https://a.example.com/',
      { headers: { authorization: 'Bearer secret', cookie: 's=1' } },
      { allowedHosts: ['*.example.com'], fetch: fetchImpl, resolveHost: null }
    )
    assert.equal(seen.length, 2)
    assert.equal(seen[0]!.headers.get('authorization'), 'Bearer secret')
    assert.equal(seen[1]!.headers.get('authorization'), null)
    assert.equal(seen[1]!.headers.get('cookie'), null)
  })
})

describe('setDefaultHostResolver', () => {
  test('is reachable from the safe-fetch entry point and swaps the resolver safeFetch uses', async () => {
    setDefaultHostResolver(async () => ['10.0.0.5'])
    try {
      await assert.rejects(
        safeFetch('http://rebinding.example/', {}, { allowHosts: [] }),
        NetworkHostNotAllowedError
      )
    } finally {
      setDefaultHostResolver(undefined)
    }
  })
})
