import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  connectRealtimeRoom,
  RoomError,
  type RoomRequest,
  type RoomSnapshot,
} from '@pikku/core/realtime'
import { startBackend } from '../../bin/backend-harness.js'
import {
  ADMIN_USER,
  STAFF_USER,
  type SeedUser,
} from '../../src/auth-fixtures.js'

async function login(base: string, user: SeedUser) {
  const response = await fetch(base + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ email: user.email, password: user.password }),
  })
  assert.equal(response.status, 200)
  const {
    user: { id },
  } = (await response.json()) as { user: { id: string } }
  const cookie = response.headers
    .getSetCookie()
    .map((s) => s.split(';')[0])
    .join('; ')
  assert.ok(cookie)
  return { id, cookie }
}

test('two signed-in users and two tabs keep distinct room identities and recover an unacknowledged edit', async () => {
  const server = await startBackend()
  const { apiUrl } = server
  try {
    await server.waitUntilReady({ timeoutMs: 120_000 })
    const post = (request: RoomRequest<number, string>, cookie = '') =>
      fetch(apiUrl + '/rpc/sharedCounter', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: apiUrl, cookie },
        body: JSON.stringify({ rpcName: 'sharedCounter', data: { request } }),
      })
    const [one, two] = await Promise.all([
      login(apiUrl, ADMIN_USER),
      login(apiUrl, STAFF_USER),
    ])
    assert.notEqual(one.id, two.id)
    const unsigned = await post({ type: 'sync', connectionId: 'no-user' })
    assert.ok(
      [401, 403].includes(unsigned.status),
      'Anonymous sync should return 401 or 403, got (' + unsigned.status + ')'
    )
    await unsigned.body?.cancel()
    const received: string[] = []
    const open = (cookie: string, lose = false) =>
      connectRealtimeRoom<number, number, string>({
        retryMs: 5,
        exchange: async (request) => {
          const res = await post(request, cookie)
          assert.equal(res.status, 200)
          const reply = (await res.json()) as {
            snapshot?: RoomSnapshot<number, string>
            conflict?: boolean
          }
          if (reply.conflict) throw new RoomError('conflict')
          assert.ok(reply.snapshot)
          if (lose && request.type === 'edit') {
            received.push(request.id)
            if (received.length === 1)
              return { ...reply.snapshot, receipt: undefined }
          }
          return reply.snapshot
        },
        onSnapshot() {},
      })
    const a = open(one.cookie, true)
    const b = open(two.cookie)
    const tab = open(one.cookie)
    try {
      await Promise.all([a.ready, b.ready, tab.ready])
      a.setPresence('step-one')
      tab.setPresence('step-two')
      await Promise.all([a.sync(), tab.sync()])
      await b.sync()
      assert.equal(b.current!.self.id, two.id)
      assert.deepEqual(
        b
          .current!.members.filter((m) => m.actor.id === one.id)
          .map((m) => m.presence)
          .sort((a, b) => String(a).localeCompare(String(b))),
        ['step-one', 'step-two']
      )
      const evict = await post(
        { type: 'leave', connectionId: a.connectionId },
        two.cookie
      )
      assert.equal(evict.status, 403)
      await evict.body?.cancel()
      const receipt = await a.edit(7)
      assert.deepEqual(received, [receipt.id, receipt.id])
      assert.equal(receipt.actor.id, one.id)
      await assert.rejects(
        b.edit(99, { base: 0 }),
        (e: unknown) => e instanceof RoomError && e.code === 'conflict'
      )
      await b.sync()
      assert.equal(b.current!.state, 7)
      assert.equal((await b.edit(2)).actor.id, two.id)
      await tab.close()
      await a.sync()
      assert.equal(a.current!.members.length, 2)
      assert.equal(a.current!.state, 9)
      assert.equal(a.current!.version, 2)
    } finally {
      await Promise.all([a.close(), b.close(), tab.close()])
    }
  } finally {
    server.stop()
  }
})
