import assert from 'node:assert/strict'
import { pikkuScenarioStep, requireScenarioEnv } from '#pikku/scenario'
import { openRoomEditor, viewerFor } from './room-editors.js'
import { eventually } from './room.steps.js'

export const checkRoomCursor = pikkuScenarioStep<void, void>({
  name: 'checkRoomCursor',
  description:
    'Coalesce a burst of timeline positions and reject invalid coordinates',
  default: async (_services, _input, { scenarioStep }) => {
    const { peer, sheet } = viewerFor(scenarioStep.runId)
    assert.ok(peer)
    const { channelId } = peer
    const updates: unknown[] = []
    const stop = sheet.cursor.subscribe((event) => updates.push(event))
    await Promise.all(
      Array.from({ length: 100 }, (_, t) =>
        peer.sheet.cursor.set({ x: 1, y: 2, t })
      )
    )
    const current = { x: 1, y: 2, t: 99 }
    await eventually(() => !!sheet.cursor.get(channelId))
    assert.deepEqual(updates, [{ channelId, current }])
    await assert.rejects(peer.sheet.cursor.set({ x: 1, y: 2 }))
    const late = openRoomEditor(
      scenarioStep.runId,
      requireScenarioEnv(scenarioStep).apiUrl
    )
    await late.connected()
    const snapshot = await late.client.rooms.join('sheet', scenarioStep.runId)
    assert.deepEqual(snapshot.cursor.get(), { [channelId]: current })
    await peer.sheet.cursor.clear()
    await eventually(() => updates.length === 2)
    assert.deepEqual(updates[1], { channelId, current: undefined })
    stop()
  },
})

export const checkCursorDisconnect = pikkuScenarioStep<void, void>({
  name: 'checkCursorDisconnect',
  description:
    'Hide the cursor through disconnect and resume without losing the selection',
  default: async (_services, _input, { scenarioStep }) => {
    const { peer, sheet, changes } = viewerFor(scenarioStep.runId)
    assert.ok(peer)
    const { channelId } = peer
    await peer.sheet.locations.set('selection', { sheet: 'Stock', cell: 'A2' })
    await peer.sheet.cursor.set({ x: 3, y: 4, t: 2 })
    await eventually(() => !!sheet.cursor.get(channelId))
    peer.editor.socket.terminate()
    await eventually(() =>
      changes.includes(channelId + '/connected/disconnected')
    )
    assert.equal(sheet.cursor.get(channelId), undefined)
    await eventually(() =>
      changes.includes(channelId + '/disconnected/connected')
    )
    assert.deepEqual(peer.sheet.cursor.get(), {})
    assert.ok(sheet.locations.get(channelId)?.selection)
  },
})
