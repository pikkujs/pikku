import type { sheetRoom } from '../../src/wirings/channel.wirings.js'
import assert from 'node:assert/strict'
import { pikkuScenarioStep, requireScenarioEnv } from '#pikku/scenario'
import { openRoomEditor, viewerFor } from './room-editors.js'
import { eventually } from './room.steps.js'

export const checkRoomLocations = pikkuScenarioStep<void, void>({
  name: 'checkRoomLocations',
  description: 'Validate keyed selections and observe a late join snapshot',
  default: async (_services, _input, { scenarioStep }) => {
    const { runId } = scenarioStep
    const { peer, sheet } = viewerFor(runId)
    assert.ok(peer)
    const { channelId } = peer
    const mine = peer.sheet.locations
    const cell = { sheet: 'Stock', cell: 'A2' }
    const events: unknown[] = []
    const stop = sheet.locations.subscribe((change) => events.push(change))
    await mine.set('selection', cell)
    await eventually(() => events.length === 1)
    assert.deepEqual(events[0], {
      channelId,
      key: 'selection',
      previous: undefined,
      current: cell,
    })
    await assert.rejects(mine.set('selection', { cell: 5 }))
    assert.deepEqual(mine.get(channelId), { selection: cell })
    await sheet.locations.set('selection', { ...cell, cell: 'B5' })
    await mine.set('anchor', cell)
    await mine.delete('selection')
    await eventually(
      () =>
        sheet.locations.get(channelId)?.anchor !== undefined &&
        !sheet.locations.get(channelId)?.selection
    )
    const other = openRoomEditor(runId, requireScenarioEnv(scenarioStep).apiUrl)
    await other.connected()
    const late = await other.client.rooms.join<typeof sheetRoom>('sheet', runId)
    const anchor: string | undefined =
      late.locations.get(channelId)?.anchor?.cell
    assert.equal(anchor, 'A2')
    assert.deepEqual(late.locations.get(), sheet.locations.get())
    stop()
    const count = events.length
    await mine.set('selection', cell)
    await eventually(() => !!sheet.locations.get(channelId)?.selection)
    assert.equal(events.length, count)
  },
})

export const checkResumedLocations = pikkuScenarioStep<void, void>({
  name: 'checkResumedLocations',
  description: 'Resume named selections and clear them on leave',
  default: async (_services, _input, { scenarioStep }) => {
    const { peer, sheet, changes } = viewerFor(scenarioStep.runId)
    assert.ok(peer)
    const { channelId, editor } = peer
    const mine = peer.sheet.locations
    editor.socket.terminate()
    await eventually(() =>
      changes.includes(channelId + '/disconnected/connected')
    )
    await eventually(() => mine.get(channelId)?.anchor !== undefined)
    await mine.clear()
    await eventually(() => !sheet.locations.get(channelId))
    assert.equal(Object.keys(sheet.locations.get()).length, 1)
    await mine.set('selection', { sheet: 'Stock', cell: 'A2' })
    await peer.sheet.leave()
    await eventually(() => !sheet.members.get(channelId))
    assert.equal(sheet.locations.get(channelId), undefined)
  },
})
