import assert from 'node:assert/strict'
import {
  pikkuScenarioStep,
  pollUntil,
  requireScenarioEnv,
} from '#pikku/scenario'
import { openRoomEditor, viewerFor, watch } from './room-editors.js'

export async function eventually(check: () => boolean) {
  assert.ok(
    await pollUntil(() => check() || undefined, {
      intervalMs: 10,
      timeoutMs: 3500,
    })
  )
}

export const watchSheetMembers = pikkuScenarioStep<void, void>({
  name: 'watchSheetMembers',
  description: 'Watch an isolated sheet through the generated editor client',
  default: async (_services, _input, { scenarioStep }) => {
    const { runId } = scenarioStep
    const editor = openRoomEditor(
      runId,
      requireScenarioEnv(scenarioStep).apiUrl
    )
    await editor.connected()
    const sheet = await editor.client.rooms.join('sheet', runId)
    assert.equal(Object.keys(sheet.members.get()).length, 1)
    const changes: string[] = []
    const unsubscribe = sheet.members.subscribe(
      ({ channelId, previous, current }) =>
        changes.push([channelId, previous?.status, current?.status].join('/'))
    )
    watch(runId, { editor, sheet, changes, unsubscribe })
  },
})

export const joinSheetEditors = pikkuScenarioStep<void, void>({
  name: 'joinSheetEditors',
  description:
    'Join the same sheet from a second tab and another signed-in user',
  default: async (_services, _input, { scenarioStep }) => {
    const { runId } = scenarioStep
    const { apiUrl } = requireScenarioEnv(scenarioStep)
    const viewer = viewerFor(runId)
    const tab = openRoomEditor(runId, apiUrl, viewer.editor.headers)
    const editor = openRoomEditor(runId, apiUrl)
    await Promise.all([tab.connected(), editor.connected()])
    await tab.client.rooms.join('sheet', runId)
    const sheet = await editor.client.rooms.join('sheet', runId)
    const members = Object.values(sheet.members.get())
    assert.equal(
      members.filter((m) => m.userId === viewer.editor.headers['x-user-id'])
        .length,
      2
    )
    const member = members.find((m) => m.userId === editor.headers['x-user-id'])
    assert.ok(member)
    assert.deepEqual(Object.keys(member).sort(), [
      'channelId',
      'status',
      'userId',
    ])
    viewer.peer = { editor, sheet, channelId: member.channelId }
    await eventually(() => viewer.changes.length === 2)
    assert.deepEqual(viewer.sheet.members.get(), sheet.members.get())
  },
})

export const checkSheetMembers = pikkuScenarioStep<void, void>({
  name: 'checkSheetMembers',
  description: 'Leaving one instance retains other instances and the channel',
  default: async (_services, _input, { scenarioStep }) => {
    const { runId } = scenarioStep
    const viewer = viewerFor(runId)
    const { peer, changes, sheet } = viewer
    assert.ok(peer)
    const other = await peer.editor.client.rooms.join('sheet', runId + '-other')
    assert.equal(Object.keys(other.members.get()).length, 1)
    assert.equal(
      await peer.editor.client.rooms.join('sheet', runId),
      peer.sheet
    )
    await peer.sheet.leave()
    await eventually(() => !sheet.members.get(peer.channelId))
    assert.deepEqual(changes.slice(1), [
      peer.channelId + '//connected',
      peer.channelId + '/connected/',
    ])
    assert.ok(other.members.get(peer.channelId))
    viewer.unsubscribe()
    await peer.editor.client.rooms.join('sheet', runId)
    await eventually(() => !!sheet.members.get(peer.channelId))
    assert.equal(changes.length, 3)
    peer.editor.actions.send('read', {})
    assert.equal((await peer.editor.reply('read')).channelId, peer.channelId)
  },
})

export const checkSheetAccess = pikkuScenarioStep<void, void>({
  name: 'checkSheetAccess',
  description:
    'Scope and permission denials are isolated from the editor channel',
  default: async (_services, _input, { scenarioStep }) => {
    const { runId } = scenarioStep
    const { apiUrl } = requireScenarioEnv(scenarioStep)
    const { editor, changes } = viewerFor(runId)
    const anonymous = openRoomEditor(
      runId,
      apiUrl,
      { 'x-user-id': '' },
      '/heartbeat'
    )
    await anonymous.connected()
    await assert.rejects(
      anonymous.client.rooms.join('sheet', runId),
      /Room access denied/
    )
    const denied = openRoomEditor(runId, apiUrl, { 'x-updates': 'deny' })
    const tenant = openRoomEditor(runId, apiUrl, { 'x-org-id': runId })
    await Promise.all([denied.connected(), tenant.connected()])
    await assert.rejects(
      denied.client.rooms.join('sheet', runId),
      /Room access denied/
    )
    await assert.rejects(editor.client.rooms.join('sheet', 'private'))
    await assert.rejects(editor.client.rooms.join('unknown', runId))
    const roster = await editor.client.rooms.join('roster', runId)
    await assert.rejects(roster.locks.acquire('A2'), /rejected/)
    await assert.rejects(roster.cursor.set({ x: 1 }), /rejected/)
    await assert.rejects(
      roster.locations.set('selection', { cell: 'A2' }),
      /rejected/
    )
    assert.equal(Object.keys(roster.members.get()).length, 1)
    await roster.leave()
    const isolated = await tenant.client.rooms.join('sheet', runId)
    assert.equal(Object.keys(isolated.members.get()).length, 1)
    assert.deepEqual(changes, [])
    editor.actions.send('read', {})
    assert.ok((await editor.reply('read')).channelId)
  },
})

export const checkSheetRecovery = pikkuScenarioStep<void, void>({
  name: 'checkSheetRecovery',
  description:
    'Observe suspension, restoration and removal after revoked access',
  default: async (_services, _input, { scenarioStep }) => {
    const { peer, changes, sheet } = viewerFor(scenarioStep.runId)
    assert.ok(peer)
    const { editor, channelId } = peer
    editor.socket.terminate()
    await eventually(() => changes.length >= 3)
    const resumed = await editor.client.rooms.join('sheet', scenarioStep.runId)
    await resumed.locations.set('selection', { sheet: 'Stock', cell: 'C4' })
    await eventually(() => !!sheet.locations.get(channelId)?.selection)
    await eventually(() => changes.length >= 4)
    assert.deepEqual(changes.slice(2), [
      channelId + '/connected/disconnected',
      channelId + '/disconnected/connected',
    ])
    await eventually(() => Object.keys(peer.sheet.members.get()).length === 3)
    delete editor.headers['x-updates']
    editor.socket.terminate()
    await eventually(() => !sheet.members.get(channelId))
    await eventually(() => Object.keys(peer.sheet.members.get()).length === 0)
    assert.equal(changes.at(-1), channelId + '/disconnected/')
  },
})

export const checkSheetDisconnect = pikkuScenarioStep<
  { resume: boolean },
  void
>({
  name: 'checkSheetDisconnect',
  description:
    'Stop reconnecting and observe the channel deadline from the other editor',
  default: async (_services, { resume }, { scenarioStep }) => {
    const { runId } = scenarioStep
    const { sheet, changes } = viewerFor(runId)
    const start = changes.length
    const editor = openRoomEditor(
      runId,
      requireScenarioEnv(scenarioStep).apiUrl,
      undefined,
      resume ? '/short-session' : '/heartbeat'
    )
    await editor.connected()
    const joined = await editor.client.rooms.join('sheet', runId)
    const member = Object.values(joined.members.get()).find(
      (m) => m.userId === editor.headers['x-user-id']
    )
    assert.ok(member)
    const { channelId } = member
    await eventually(() => !!sheet.members.get(channelId))
    editor.socket.terminate()
    editor.client.close()
    await eventually(() => !sheet.members.get(channelId))
    assert.deepEqual(changes.slice(start), [
      channelId + '//connected',
      ...(resume
        ? [channelId + '/connected/disconnected', channelId + '/disconnected/']
        : [channelId + '/connected/']),
    ])
  },
})
