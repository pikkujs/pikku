import assert from 'node:assert'
import { beforeEach, describe, test } from 'node:test'
import { httpRouter } from '@pikku/core/http'
import { pikkuState, resetPikkuState } from '@pikku/core/state'
import { rpcNameOfRoute } from '../../../src/functions/mocks/route-function.js'

const none = () => null

describe('rpcNameOfRoute', () => {
  const wire = (
    method: any,
    route: string,
    meta: object,
    wiring: object = {}
  ) => {
    const http = pikkuState(null, 'http', 'meta') as any
    http[method] ??= {}
    http[method][route] = { route, method, ...meta }
    const routes = pikkuState(null, 'http', 'routes')
    if (!routes.has(method)) routes.set(method, new Map())
    routes.get(method)!.set(route, { route, method, ...wiring } as any)
    httpRouter.reset()
  }
  beforeEach(() => {
    resetPikkuState()
    httpRouter.reset()
  })

  test('resolves a static route, a param route and a prefixed route to the rpc name', () => {
    pikkuState(null, 'rpc', 'meta').listBookings = 'bookings.list'
    pikkuState(null, 'rpc', 'meta').getBooking = 'getBooking'
    wire('get', '/v1/bookings', { pikkuFuncId: 'bookings.list' })
    wire('get', '/v1/bookings/:id', { pikkuFuncId: 'getBooking' })
    assert.strictEqual(
      rpcNameOfRoute('get', '/v1/bookings', none),
      'listBookings'
    )
    assert.strictEqual(
      rpcNameOfRoute('get', '/v1/bookings/42', none),
      'getBooking'
    )
  })

  test('no match, wrong method and a function with no rpc name give nothing', () => {
    wire('get', '/a', { pikkuFuncId: 'noRpc' })
    assert.strictEqual(rpcNameOfRoute('get', '/b', none), undefined)
    assert.strictEqual(rpcNameOfRoute('post', '/a', none), undefined)
    assert.strictEqual(rpcNameOfRoute('get', '/a', none), undefined)
  })

  test('an addon route is ns:fn, and one of an unwired package gives nothing', () => {
    pikkuState(null, 'addons', 'packages').set('studio', {
      package: '@x/studio',
    } as any)
    wire('get', '/studio/account', {
      pikkuFuncId: 'account',
      packageName: '@x/studio',
    })
    wire('get', '/other', { pikkuFuncId: 'o', packageName: '@x/none' })
    assert.strictEqual(
      rpcNameOfRoute('get', '/studio/account', none),
      'studio:account'
    )
    assert.strictEqual(rpcNameOfRoute('get', '/other', none), undefined)
  })

  test('a project route that references an addon function by its namespaced id is ns:fn', () => {
    pikkuState(null, 'addons', 'packages').set('studio', {
      package: '@x/studio',
      expose: true,
    } as any)
    pikkuState('@x/studio', 'function', 'meta').account = {
      pikkuFuncId: 'account',
      expose: true,
    } as any
    wire('post', '/studio/account', { pikkuFuncId: 'studio:account' })
    wire('post', '/studio/nope', { pikkuFuncId: 'studio:nope' })
    assert.strictEqual(
      rpcNameOfRoute('post', '/studio/account', none),
      'studio:account'
    )
    assert.strictEqual(rpcNameOfRoute('post', '/studio/nope', none), undefined)
  })

  test('streams, non-JSON routes, upgrades and event-stream requests are not resolved', () => {
    pikkuState(null, 'rpc', 'meta').f = 'f'
    wire('get', '/sse', { pikkuFuncId: 'f', sse: true }, { sse: true })
    wire('get', '/dl', { pikkuFuncId: 'f' }, { returnsJSON: false })
    wire('get', '/xml', { pikkuFuncId: 'f' }, { contentType: 'xml' })
    wire('get', '/ok', { pikkuFuncId: 'f' })
    assert.strictEqual(rpcNameOfRoute('get', '/xml', none), undefined)
    assert.strictEqual(rpcNameOfRoute('get', '/sse', none), undefined)
    assert.strictEqual(rpcNameOfRoute('get', '/dl', none), undefined)
    assert.strictEqual(rpcNameOfRoute('get', '/ok', none), 'f')
    assert.strictEqual(
      rpcNameOfRoute('get', '/ok', (n) =>
        n === 'upgrade' ? 'websocket' : null
      ),
      undefined
    )
    assert.strictEqual(
      rpcNameOfRoute('get', '/ok', (n) =>
        n === 'accept' ? 'text/event-stream' : null
      ),
      undefined
    )
  })
})
