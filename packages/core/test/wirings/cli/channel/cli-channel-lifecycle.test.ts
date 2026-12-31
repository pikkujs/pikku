import type { CorePikkuCLIClientRender } from '../../../../src/wirings/cli/channel/index.js'
import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import { pikkuState } from '../../../../src/pikku-state.js'
import { executeCLIViaChannel } from '../../../../src/wirings/cli/channel/cli-channel-runner.js'
import { executeRawCLIViaChannel } from '../../../../src/wirings/cli/channel/cli-raw-client-runner.js'

type Receive = (message: unknown) => void

function channel(readyState = 1) {
  const subscribers = new Set<Receive>()
  const listeners = new Map<string, Set<Receive>>()
  const sent: string[] = []
  let closes = 0
  const pikkuWS = {
    subscribe(callback: Receive) {
      subscribers.add(callback)
    },
    unsubscribe(callback: Receive) {
      subscribers.delete(callback)
    },
    getRoute: () => ({
      subscribe(_id: string, callback: Receive) {
        subscribers.add(callback)
      },
      unsubscribe(_id: string, callback: Receive) {
        subscribers.delete(callback)
      },
      send(id: string) {
        sent.push(id)
      },
    }),
    ws: {
      readyState,
      close() {
        closes++
      },
      addEventListener(name: string, handler: Receive) {
        const callbacks = listeners.get(name) ?? new Set<Receive>()
        callbacks.add(handler)
        listeners.set(name, callbacks)
      },
      removeEventListener(name: string, handler: Receive) {
        listeners.get(name)?.delete(handler)
      },
    },
  }
  return {
    pikkuWS,
    sent,
    receive(message: unknown) {
      for (const callback of subscribers) callback(message)
    },
    emit(event: string, error?: unknown) {
      for (const callback of listeners.get(event) ?? []) callback(error)
    },
    checkCleanup() {
      assert.equal(subscribers.size, 0)
      for (const [name, group] of listeners) assert.equal(group.size, 0, name)
      assert.equal(closes, 1)
    },
  }
}

function configure() {
  pikkuState(null, 'cli', 'meta', {
    programs: {
      local: {
        program: 'local',
        options: {},
        commands: {
          print: {
            pikkuFuncId: 'print',
            options: {
              command: { type: 'string', description: 'Command text' },
            },
            positionals: [],
          },
        },
      },
    },
    renderers: {},
  })
}

function parsed(
  ws: ReturnType<typeof channel>,
  render: (data: unknown) => Promise<void>,
  args = ['print']
) {
  configure()
  return executeCLIViaChannel({
    pikkuWS: ws.pikkuWS,
    programName: 'local',
    args,
    defaultRenderer: (_, data) => render(data),
  })
}

for (const mode of ['parsed', 'raw']) {
  test(`${mode} output stays ordered and finishes before the run settles`, async () => {
    const ws = channel()
    const seen: unknown[] = []
    const { promise, resolve } = Promise.withResolvers<void>()
    let finished = false
    const render = async (data: unknown) => {
      if (data === 'first') await promise
      seen.push(data)
    }
    const result = (
      mode === 'parsed'
        ? parsed(ws, render)
        : executeRawCLIViaChannel({
            pikkuWS: ws.pikkuWS,
            args: ['print'],
            defaultRenderer: (_, data) => render(data),
          })
    ).then((exit) => {
      finished = true
      return exit
    })
    ws.receive(
      mode === 'parsed' ? 'first' : { action: 'cli-output', data: 'first' }
    )
    ws.receive(
      mode === 'parsed' ? 'second' : { action: 'cli-result', result: 'second' }
    )
    ws.receive({ action: 'cli-control', event: 'complete', exitCode: 7 })
    ws.emit('close')
    ws.receive(
      mode === 'parsed' ? 'late' : { action: 'cli-output', data: 'late' }
    )
    await new Promise<void>((done) => setImmediate(done))
    const early = [...seen]
    const settledEarly = finished
    resolve()
    assert.equal(await result, mode === 'parsed' ? undefined : 7)
    assert.deepEqual(early, [])
    assert.equal(settledEarly, false)
    assert.deepEqual(seen, ['first', 'second'])
    ws.checkCleanup()
  })
}

test('a parsed renderer failure closes every subscription even before completion', async () => {
  const ws = channel()
  const failure = new Error('renderer unavailable')
  const result = parsed(ws, async () => {
    throw failure
  })
  ws.receive('output')
  await assert.rejects(result, failure)
  ws.checkCleanup()
})

test('a late open cannot send a command after the socket has failed', async () => {
  const ws = channel(0)
  const failure = new Error('disconnected')
  const result = parsed(ws, async () => {})
  ws.emit('error', failure)
  await assert.rejects(result, failure)
  ws.emit('open')
  assert.deepEqual(ws.sent, [])
  ws.checkCleanup()
})

test('the parsed command name cannot be replaced by an input option', async () => {
  const ws = channel()
  const result = parsed(ws, async () => {}, ['print', '--command', 'other'])
  ws.receive({ action: 'cli-control', event: 'complete' })
  await assert.rejects(result, /command.*reserved/i)
  assert.deepEqual(ws.sent, [])
})

test('a late parsed renderer failure still rejects after server completion', async () => {
  const ws = channel()
  const failure = new Error('output failed')
  const gate = Promise.withResolvers<void>()
  const result = parsed(ws, async () => {
    await gate.promise
    throw failure
  })
  ws.receive('output')
  ws.receive({ action: 'cli-control', event: 'complete' })
  gate.resolve()
  await assert.rejects(result, failure)
  ws.checkCleanup()
})

test('raw renderer errors do not hide later output or change the exit code', async () => {
  const ws = channel()
  const failure = new Error('output failed')
  const seen: unknown[] = []
  const errors: unknown[] = []
  const report = console.error
  try {
    console.error = (error: unknown) => {
      errors.push(error)
    }
    const result = executeRawCLIViaChannel({
      pikkuWS: ws.pikkuWS,
      args: ['print'],
      defaultRenderer: async (_, data) => {
        if (data === 'first') throw failure
        seen.push(data)
      },
    })
    ws.receive({ action: 'cli-output', data: 'first' })
    ws.receive({ action: 'cli-result', result: 'again' })
    ws.receive({ action: 'cli-control', event: 'complete', exitCode: 5 })
    assert.equal(await result, 5)
  } finally {
    console.error = report
  }
  assert.deepEqual(seen, ['again'])
  assert.deepEqual(errors, [failure])
  ws.checkCleanup()
})

for (const mode of ['parsed', 'raw']) {
  test(`${mode} client provides only the client logger and no session`, async () => {
    const ws = channel()
    const seen: unknown[] = []
    const renderer: CorePikkuCLIClientRender<unknown> = (
      services,
      data,
      session
    ) => {
      assert.deepStrictEqual(Object.keys(services), ['logger'])
      assert.strictEqual(session, undefined)
      services.logger.info('rendered')
      seen.push(data)
    }
    const original = console.info
    try {
      console.info = (message: unknown) => {
        seen.push(message)
      }
      configure()
      const run =
        mode === 'parsed'
          ? executeCLIViaChannel({
              pikkuWS: ws.pikkuWS,
              programName: 'local',
              args: ['print'],
              renderers: { print: renderer },
            })
          : executeRawCLIViaChannel({
              pikkuWS: ws.pikkuWS,
              args: ['print'],
              renderers: { print: renderer },
            })
      ws.receive(
        mode === 'parsed'
          ? 'done'
          : { action: 'cli-result', commandId: 'print', result: 'done' }
      )
      ws.receive({ action: 'cli-control', event: 'complete' })
      await run
    } finally {
      console.info = original
    }
    assert.deepStrictEqual(seen, ['rendered', 'done'])
    ws.checkCleanup()
  })
}
