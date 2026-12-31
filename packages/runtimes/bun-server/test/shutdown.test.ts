import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPikkuState, setSingletonServices } from '@pikku/core/state'
import type { Logger } from '@pikku/core/services'
import { addFunction } from '@pikku/core/function'
import { httpRouter, wireHTTP } from '@pikku/core/http'
import { pikkuState } from '@pikku/core/state'
import { PikkuBunServer } from '../src/pikku-bun-server.js'

const warnings: string[] = []
const logger = {
  info: () => {},
  error: () => {},
  warn: (message: string) => warnings.push(message),
  debug: () => {},
  trace: () => {},
  setLevel: () => {},
} as unknown as Logger

async function start(
  events: string[],
  run: () => Promise<unknown>,
  shutdownGracePeriodMs?: number
) {
  setSingletonServices({
    logger,
    schema: { compileSchema: () => {}, getSchemaNames: () => new Set() },
    store: { stop: async () => events.push('services stopped') },
  } as any)
  pikkuState(null, 'function', 'meta').work = {
    pikkuFuncId: 'work',
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
  pikkuState(null, 'http', 'meta').get['/work'] = {
    pikkuFuncId: 'work',
    route: '/work',
    method: 'get',
  } as any
  addFunction('work', { func: run } as any)
  wireHTTP({
    method: 'get',
    route: '/work',
    auth: false,
    func: { func: run },
  } as any)
  httpRouter.initialize()
  const server = new PikkuBunServer(
    { port: 0, hostname: 'localhost', shutdownGracePeriodMs },
    logger
  )
  await server.init()
  await server.start()
  return { server, url: `http://localhost:${server.port}/work` }
}

/** Runs the signal handler without letting it end the test process. */
async function terminate(server: PikkuBunServer) {
  const exit = process.exit
  const before = ['SIGTERM', 'SIGINT'].map((signal) => ({
    signal,
    listeners: process.listeners(signal as NodeJS.Signals),
  }))
  const exited = new Promise<void>((resolve) => {
    process.exit = (() => resolve()) as never
  })
  try {
    server.enableExitOnSignals()
    process.emit('SIGTERM' as never)
    await exited
  } finally {
    process.exit = exit
    for (const { signal, listeners } of before)
      for (const listener of process.listeners(signal as NodeJS.Signals))
        if (!listeners.includes(listener)) process.off(signal, listener)
  }
}

describe('PikkuBunServer shutdown', () => {
  afterEach(() => {
    resetPikkuState()
    warnings.length = 0
  })

  test('an open request finishes before its services stop', async () => {
    const events: string[] = []
    const { server, url } = await start(events, async () => {
      events.push('request started')
      await new Promise((resolve) => setTimeout(resolve, 150))
      events.push('request finished')
      return { done: true }
    })
    const response = fetch(url)
    while (!events.length) await new Promise((r) => setTimeout(r, 5))
    await terminate(server)
    assert.deepEqual(await (await response).json(), { done: true })
    assert.deepEqual(events, [
      'request started',
      'request finished',
      'services stopped',
    ])
    assert.deepEqual(warnings, [])
  })

  test('a request that outlives the grace period does not hold the shutdown', async () => {
    const events: string[] = []
    const { server, url } = await start(
      events,
      async () => {
        events.push('request started')
        await new Promise((resolve) => setTimeout(resolve, 3_000))
      },
      100
    )
    const response = fetch(url).then(
      () => 'answered',
      () => 'closed'
    )
    while (!events.length) await new Promise((r) => setTimeout(r, 5))
    const started = Date.now()
    await terminate(server)
    assert.ok(Date.now() - started < 1_500)
    assert.equal(await response, 'closed')
    assert.deepEqual(events, ['request started', 'services stopped'])
    assert.match(warnings.join(), /shutdown grace \(100ms\) elapsed/)
  })
})
