import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { PikkuUWSServer } from '../src/index.js'

describe('@pikku/uws', () => {
  test('exports the uws server API', () => {
    assert.equal(typeof PikkuUWSServer, 'function')
  })

  test('stop before start rejects with an error', async () => {
    const server = new PikkuUWSServer(
      { hostname: '127.0.0.1', port: 0 } as any,
      { info() {}, error() {} } as any
    )
    await assert.rejects(server.stop(), {
      name: 'Error',
      message: /Unable to stop server/,
    })
  })
})
