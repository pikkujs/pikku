import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'

import { createScratchPool } from '../../../../src/functions/db/postgres/scratch-server.js'

const message = (type: string, body: Buffer) => {
  const length = Buffer.alloc(4)
  length.writeInt32BE(body.length + 4)
  return Buffer.concat([Buffer.from(type), length, body])
}
const authenticated = message('R', Buffer.alloc(4))
const ready = message('Z', Buffer.from('I'))
const selected = message('C', Buffer.from('SELECT 0\0'))
const terminated = message(
  'E',
  Buffer.from(
    'SFATAL\0C57P01\0Mterminating connection due to administrator command\0\0'
  )
)

test('a scratch pool survives its database being dropped as it closes', async () => {
  // Answers a client that says goodbye the way a forced drop does.
  let cutOff = 0
  const server = createServer((socket) => {
    let started = false
    socket.on('error', () => {})
    socket.on('data', (data) => {
      if (!started) {
        started = true
        socket.write(Buffer.concat([authenticated, ready]))
      } else if (data[0] === 'Q'.charCodeAt(0)) {
        socket.write(Buffer.concat([selected, ready]))
      } else if (data[0] === 'X'.charCodeAt(0)) {
        cutOff++
        socket.end(terminated)
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo

  const uncaught: unknown[] = []
  const collect = (error: unknown) => uncaught.push(error)
  process.on('uncaughtException', collect)
  try {
    const pool = await createScratchPool(
      `postgres://user:unused@127.0.0.1:${port}/scratch`
    )
    await pool.query('select 1')
    // Not `once(pool, …)`, which listens for `error` too.
    const closed = new Promise((resolve) => pool.once('remove', resolve))
    await pool.end()
    await closed
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(cutOff, 1)
    assert.deepEqual(uncaught, [])
  } finally {
    process.off('uncaughtException', collect)
    server.close()
  }
})
