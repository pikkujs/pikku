import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import WebSocket from 'ws'
import { pikkuScenarioStep, requireScenarioEnv } from '#pikku/scenario'
import { editorFor, openEditor, type EditorClient } from './channel-client.js'

// The SDK deliberately never reuses a key. Only the replay tests need raw frames.
const prefix = '\u001epikku:'
async function claim(editor: EditorClient, headers: Record<string, string>) {
  const peer = new WebSocket(editor.socket.url, { headers })
  const signal = AbortSignal.timeout(3000)
  const next = async () => String((await once(peer, 'message', { signal }))[0])
  try {
    assert.equal(await next(), prefix + 'hello')
    assert.ok(editor.ticket)
    peer.send(prefix + 'open:' + editor.ticket)
    assert.ok((await next()).startsWith(prefix + 'ready:'))
    peer.send(JSON.stringify({ action: 'read' }))
    const reply = JSON.parse(await next())
    assert.equal(reply.action, 'read')
    assert.ok(reply.channelId)
    return {
      channelId: String(reply.channelId),
      value: reply.value as number | undefined,
    }
  } finally {
    peer.close()
  }
}

export const saveShortSession = pikkuScenarioStep<void, { channelId: string }>({
  name: 'saveShortSession',
  description: 'Remember a value in a channel with a one second deadline',
  default: async (_services, _input, { scenarioStep }) => {
    const editor = openEditor(
      scenarioStep.runId,
      requireScenarioEnv(scenarioStep).apiUrl,
      '/short-session'
    )
    await editor.connected()
    editor.actions.send('remember', { value: 42 })
    const { channelId } = await editor.reply('remember')
    assert.ok(channelId)
    return { channelId }
  },
})

export const endEditorConnection = pikkuScenarioStep<
  { mode: 'expiry' | 'leave' | 'logout' | 'drop' },
  void
>({
  name: 'endEditorConnection',
  description:
    'End the connection and disable automatic retries before replaying its key',
  default: async (_services, { mode }, { scenarioStep }) => {
    const editor = editorFor(scenarioStep.runId)
    const closed = once(editor.socket, 'close', {
      signal: AbortSignal.timeout(2500),
    })
    if (mode === 'leave') editor.client.close()
    else if (mode === 'logout') editor.actions.send('logout', {})
    else editor.socket.terminate()
    await closed
    editor.client.close()
    if (mode === 'expiry') await wait(1100)
  },
})

export const expectFreshChannel = pikkuScenarioStep<
  { channelId: string; change?: 'user' | 'login' },
  void
>({
  name: 'expectFreshChannel',
  description: 'Replay the key and verify the authenticated peer starts empty',
  default: async (_services, { channelId, change }, { scenarioStep }) => {
    const editor = editorFor(scenarioStep.runId)
    const headers = { ...editor.headers }
    if (change === 'user') headers['x-user-id'] = crypto.randomUUID()
    if (change === 'login') headers['x-session-id'] = crypto.randomUUID()
    const result = await claim(editor, headers)
    assert.notEqual(result.channelId, channelId)
    assert.equal(result.value, undefined)
  },
})

export const expectSingleChannelOwner = pikkuScenarioStep<
  { channelId: string },
  void
>({
  name: 'expectSingleChannelOwner',
  description:
    'Two concurrent claimants receive one recovered channel and one fresh channel',
  default: async (_services, { channelId }, { scenarioStep }) => {
    const editor = editorFor(scenarioStep.runId)
    const replies = await Promise.all([
      claim(editor, editor.headers),
      claim(editor, editor.headers),
    ])
    assert.equal(
      replies.filter((x) => x.channelId === channelId && x.value === 42).length,
      1
    )
    assert.equal(
      replies.filter((x) => x.channelId !== channelId && x.value === undefined)
        .length,
      1
    )
  },
})

export const presentKeyWithoutLogin = pikkuScenarioStep<void, void>({
  name: 'presentKeyWithoutLogin',
  description:
    'A socket without credentials presents the key and gets no private frames',
  default: async (_services, _input, { scenarioStep }) => {
    const editor = editorFor(scenarioStep.runId)
    assert.ok(editor.ticket)
    const peer = new WebSocket(editor.socket.url)
    try {
      const frames: unknown[] = []
      peer.on('message', (data) => frames.push(data))
      const closed = once(peer, 'close', { signal: AbortSignal.timeout(3000) })
      await once(peer, 'open')
      peer.send(prefix + 'open:' + editor.ticket)
      peer.send(JSON.stringify({ action: 'read' }))
      await closed
      assert.equal(frames.length, 0)
    } finally {
      peer.close()
    }
  },
})

export const checkOriginalEditor = pikkuScenarioStep<
  { channelId: string },
  void
>({
  name: 'checkOriginalEditor',
  description: 'The original socket still owns its state',
  default: async (_services, { channelId }, { scenarioStep }) => {
    const editor = editorFor(scenarioStep.runId)
    editor.actions.send('read', {})
    const reply = await editor.reply('read')
    assert.equal(reply.channelId, channelId)
    assert.equal(reply.value, 42)
  },
})

export const openWithoutStableLogin = pikkuScenarioStep<
  void,
  { issued: boolean }
>({
  name: 'openWithoutStableLogin',
  description: 'Read the channel using a user ID without a stable login ID',
  default: async (_services, _input, { scenarioStep }) => {
    const editor = openEditor(
      scenarioStep.runId,
      requireScenarioEnv(scenarioStep).apiUrl,
      '/editor',
      false
    )
    await editor.connected()
    editor.actions.send('read', {})
    assert.ok((await editor.reply('read')).channelId)
    return { issued: !!editor.ticket }
  },
})

export const expectNoChannelKey = pikkuScenarioStep<{ issued: boolean }, void>({
  name: 'expectNoChannelKey',
  description: 'No recovery key was issued',
  default: async (_services, { issued }) => assert.equal(issued, false),
})
