import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'

import '../../../.pikku/pikku-bootstrap.gen.js'
import { fetch, PikkuFetchHTTPRequest } from '@pikku/core/http'
import { PikkuFetchHTTPResponse } from '@pikku/core/http'
import { runLocalChannel } from '@pikku/core/channel/local'
import { rpcService } from '@pikku/core/rpc'
import { getSingletonServices, pikkuState } from '@pikku/core/state'
import { runPikkuFunc } from '@pikku/core/function'
import {
  auditedStoresClosed,
  closedStamps,
  auditEvents,
  createConfig,
  createSingletonServices,
  wireServicesBuilt,
} from '../../services.js'

const get = async (route: string): Promise<unknown> => {
  const response = await fetch(new Request(`http://localhost${route}`))
  assert.equal(response.status, 200)
  return response.json()
}

before(async () => {
  const config = await createConfig()
  await createSingletonServices(config)
})

describe('wire services verifier', () => {
  test('the generated runtime meta marks only the singleton-only function', () => {
    const meta = pikkuState(null, 'function', 'meta')
    assert.equal(meta.readsSingletonsOnly?.singletonServicesOnly, true)
    assert.equal(meta.readsWireService?.singletonServicesOnly, undefined)
  })

  test('a function reading only singletons never builds wire services', async () => {
    const before = wireServicesBuilt()
    assert.equal(await get('/wire-services/singletons-only'), 'singleton')
    assert.equal(wireServicesBuilt(), before)
  })

  test('local RPC only looks up the app wire factory for a function that needs it', async () => {
    const services = pikkuState(null, 'package', 'singletonServices')!
    const rpc = rpcService.getContextRPCService(services, {})
    const factories = pikkuState(null, 'package', 'factories')!
    let reads = 0
    pikkuState(null, 'package', 'factories', {
      ...factories,
      get createWireServices() {
        reads++
        return factories.createWireServices
      },
    })
    try {
      assert.equal(await rpc.invoke('readsSingletonsOnly', null), 'singleton')
      assert.equal(reads, 0)
      assert.equal(
        typeof (await rpc.invoke('readsWireService', null)),
        'string'
      )
      assert.equal(reads, 1)
    } finally {
      pikkuState(null, 'package', 'factories', factories)
    }
  })

  test('a channel-less invocation never resolves inherited channel middleware', async () => {
    const result = await runPikkuFunc(
      'rpc',
      'withoutChannel',
      'readsSingletonsOnly',
      {
        singletonServices: getSingletonServices(),
        data: () => undefined,
        wire: {},
        inheritedChannelMiddleware: [
          {
            type: 'tag',
            get tag(): string {
              throw new Error('Resolved channel metadata without a channel')
            },
          },
        ],
      }
    )
    assert.equal(result, 'singleton')
  })

  test('singleton dispatch leaves the wire factory unresolved', async () => {
    const factories = pikkuState(null, 'package', 'factories')
    let lookups = 0
    pikkuState(null, 'package', 'factories', {
      ...factories,
      get createWireServices() {
        lookups++
        return factories?.createWireServices
      },
    })
    try {
      const invoke = () =>
        runPikkuFunc('rpc', 'readsSingletonsOnly', 'readsSingletonsOnly', {
          singletonServices: getSingletonServices(),
          data: () => undefined,
          wire: {},
        })
      assert.equal(await invoke(), 'singleton')
      assert.equal(await invoke(), 'singleton')
      assert.equal(lookups, 0)
    } finally {
      pikkuState(null, 'package', 'factories', factories)
    }
  })

  test('a function that never reads analytics skips its setup', async () => {
    const services = pikkuState(null, 'package', 'singletonServices')!
    const previous = Object.getOwnPropertyDescriptor(
      services,
      'analyticsIdentity'
    )
    let reads = 0
    Object.defineProperty(services, 'analyticsIdentity', {
      configurable: true,
      enumerable: false,
      get() {
        reads++
        return undefined
      },
    })
    try {
      assert.equal(await get('/wire-services/singletons-only'), 'singleton')
      assert.equal(reads, 0)
    } finally {
      if (previous)
        Object.defineProperty(services, 'analyticsIdentity', previous)
      else delete services.analyticsIdentity
    }
  })

  test('an audited function gets the factory’s replacement for a singleton', async () => {
    const meta = pikkuState(null, 'function', 'meta')
    for (const [name, route, greeting] of [
      ['auditedReadsSingletonsOnly', 'audited', 'Audited hello, audit!'],
      [
        'auditedThroughConstant',
        'audited-constant',
        'Audited hello, constant!',
      ],
      ['auditedThroughSpread', 'audited-spread', 'Audited hello, spread!'],
    ] as const) {
      assert.equal(meta[name]?.singletonServicesOnly, undefined)
      const before = wireServicesBuilt()
      assert.equal(await get(`/wire-services/${route}`), greeting)
      assert.equal(wireServicesBuilt(), before + 1)
    }
  })

  test('an audited channel message builds its own wire services', async () => {
    const sent: Array<{ greeting: string; stamp: string }> = []
    const channel = await runLocalChannel({
      channelId: crypto.randomUUID(),
      request: new PikkuFetchHTTPRequest(
        new Request('http://localhost/wire-services/channel')
      ),
      response: new PikkuFetchHTTPResponse(),
      route: '/wire-services/channel',
    })
    assert.ok(channel)
    channel.registerOnSend((message) => {
      sent.push(
        (typeof message === 'string' ? JSON.parse(message) : message) as {
          greeting: string
          stamp: string
        }
      )
    })
    await channel.open()
    const send = async (action: string) => {
      await channel.message(JSON.stringify({ action }))
      return sent[sent.length - 1]!
    }

    const plain = await send('plain')
    assert.match(plain.greeting, /^Hello from store/)
    const built = wireServicesBuilt()
    assert.equal((await send('plain')).stamp, plain.stamp)
    assert.equal(wireServicesBuilt(), built)

    const closed = auditedStoresClosed()
    for (const calls of [1, 2]) {
      const audited = await send('audited')
      assert.equal(audited.greeting, 'Audited hello, channel!')
      assert.equal(audited.stamp, plain.stamp)
      assert.equal(wireServicesBuilt(), built + calls)
      assert.equal(auditedStoresClosed(), closed + calls)
    }
    assert.ok(!closedStamps.includes(plain.stamp))

    await channel.close()
    assert.equal(closedStamps.filter((id) => id === plain.stamp).length, 1)
  })

  test('wire services a call built itself are closed after it', async () => {
    const stamp = (await get('/wire-services/wire')) as string
    assert.ok(closedStamps.includes(stamp))
  })

  test('every audit event gets its own id', async () => {
    const before = auditEvents.length
    await get('/wire-services/audited-writes')
    await get('/wire-services/audited-writes')
    const ids = auditEvents.slice(before).map((event) => event.eventId)
    assert.equal(ids.length, 2)
    assert.ok(ids.every(Boolean))
    assert.equal(new Set(ids).size, 2)
  })

  test('a function reading a wire service builds them once per call', async () => {
    const before = wireServicesBuilt()
    assert.equal(typeof (await get('/wire-services/wire')), 'string')
    assert.equal(wireServicesBuilt(), before + 1)
  })
})
