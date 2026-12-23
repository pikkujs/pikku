import assert from 'node:assert/strict'
import { pikkuScenarioStep, requireScenarioEnv } from '#pikku/scenario'
import { openRoomEditor, viewerFor } from './room-editors.js'
import { eventually } from './room.steps.js'

export const checkRoomLocks = pikkuScenarioStep<void, void>({
  name: 'checkRoomLocks',
  description:
    'Observe renewal, contention, ownership checks and stale releases',
  default: async (_services, _input, { scenarioStep }) => {
    const { runId } = scenarioStep
    const { peer, sheet, editor } = viewerFor(runId)
    assert.ok(peer)
    const { channelId } = peer
    const changes: unknown[] = []
    const stop = sheet.locks.subscribe('A2', (change) => changes.push(change))
    const lock = await peer.sheet.locks.acquire('A2')
    assert.ok(lock)
    assert.ok(await peer.sheet.locks.acquire('B4'))
    await eventually(() => !!sheet.locks.get('B4'))
    assert.equal(await sheet.locks.acquire('A2'), null)
    assert.equal(sheet.locks.get('A2')?.channelId, channelId)
    for (const client of [peer.editor, editor]) {
      client.actions.send('ownership', { instanceId: runId, key: 'A2' })
      assert.equal(
        (await client.reply('ownership')).value,
        client === editor ? 0 : 1
      )
    }
    const initial = lock.expiresAt
    await eventually(() => (sheet.locks.get('A2')?.expiresAt ?? 0) > initial)
    assert.equal(changes.length, 1)
    await lock.release()
    await eventually(() => changes.length === 2)
    stop()
    const next = await peer.sheet.locks.acquire('A2')
    assert.ok(next)
    await lock.release()
    assert.equal(await sheet.locks.acquire('A2'), null)
    assert.equal(changes.length, 2)
    await peer.sheet.leave()
    assert.ok(await sheet.locks.acquire('B4'))
    await eventually(() => !sheet.locks.get('A2'))
  },
})

export const checkResumedLocks = pikkuScenarioStep<void, void>({
  name: 'checkResumedLocks',
  description: 'Reattach existing leases on the same authorized channel',
  default: async (_services, _input, { scenarioStep }) => {
    const { runId } = scenarioStep
    const { peer, sheet, changes } = viewerFor(runId)
    assert.ok(peer)
    const rejoined = await peer.editor.client.rooms.join('sheet', runId)
    const lock = await rejoined.locks.acquire('resume')
    assert.ok(lock)
    peer.editor.socket.terminate()
    await eventually(() =>
      changes.includes(peer.channelId + '/disconnected/connected')
    )
    await eventually(
      () => (sheet.locks.get('resume')?.expiresAt ?? 0) > lock.expiresAt
    )
    assert.equal(rejoined.locks.get('resume')?.channelId, peer.channelId)
    assert.equal(await sheet.locks.acquire('resume'), null)
    await lock.release()
    await eventually(() => !sheet.locks.get('resume'))
  },
})

export const checkExpiredLocks = pikkuScenarioStep<void, void>({
  name: 'checkExpiredLocks',
  description:
    'Stop reconnecting and observe expiry while the membership is suspended',
  default: async (_services, _input, { scenarioStep }) => {
    const { runId } = scenarioStep
    const { peer, sheet } = viewerFor(runId)
    assert.ok(peer)
    const joined = await peer.editor.client.rooms.join('sheet', runId)
    assert.ok(await joined.locks.acquire('expire'))
    const late = openRoomEditor(runId, requireScenarioEnv(scenarioStep).apiUrl)
    await late.connected()
    const snapshot = await late.client.rooms.join('sheet', runId)
    assert.deepEqual(snapshot.locks.get('expire'), sheet.locks.get('expire'))
    const changes: string[] = []
    const stop = sheet.locks.subscribe(({ key }) => changes.push(key))
    peer.editor.socket.terminate()
    peer.editor.client.close()
    await eventually(
      () => sheet.members.get(peer.channelId)?.status === 'disconnected'
    )
    assert.equal(await sheet.locks.acquire('expire'), null)
    await eventually(() => changes.includes('expire'))
    assert.equal(sheet.locks.get('expire'), undefined)
    assert.equal(sheet.members.get(peer.channelId)?.status, 'disconnected')
    assert.ok(await sheet.locks.acquire('expire'))
    stop()
  },
})
