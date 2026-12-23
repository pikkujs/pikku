import assert from 'node:assert/strict'
import {
  pikkuScenarioStep,
  requireScenarioEnv,
  pollUntil,
} from '#pikku/scenario'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import WebSocket from 'ws'
import { editorFor, openEditor, socketUrl } from './channel-client.js'

export const openChannelEditor = pikkuScenarioStep<void, { channelId: string }>(
  {
    name: 'openChannelEditor',
    description:
      'Save a value and verify a live subscription through the generated client',
    default: async (_services, _input, { scenarioStep }) => {
      const editor = openEditor(
        scenarioStep.runId,
        requireScenarioEnv(scenarioStep).apiUrl
      )
      await editor.connected()
      editor.actions.send('remember', { value: 42 })
      const saved = await editor.reply('remember')
      assert.ok(saved.channelId)
      assert.equal(saved.value, 42)
      editor.actions.send('watch', {})
      await editor.reply('watch')
      assert.equal(await editor.publish(), 1)
      return { channelId: saved.channelId }
    },
  }
)

export const interruptEditor = pikkuScenarioStep<{ revoke?: boolean }, void>({
  name: 'interruptEditor',
  description: 'Drop the socket without a close frame',
  default: async (_services, { revoke }, { scenarioStep }) => {
    const editor = editorFor(scenarioStep.runId)
    if (revoke) delete editor.headers['x-updates']
    editor.socket.terminate()
  },
})

export const checkEditorRecovery = pikkuScenarioStep<
  { channelId: string; subscribed?: boolean },
  void
>({
  name: 'checkEditorRecovery',
  description:
    'Read the original channel ID and value and check which updates arrive',
  default: async (
    _services,
    { channelId, subscribed = true },
    { scenarioStep }
  ) => {
    const editor = editorFor(scenarioStep.runId)
    await editor.connected(true)
    editor.actions.send('read', {})
    const reply = await editor.reply('read')
    assert.equal(reply.channelId, channelId)
    assert.equal(reply.value, 42)
    assert.equal(await editor.publish(), subscribed ? 1 : 0)
  },
})

// Native WebSocket control frames are visible on the transport, outside the SDK.
export const exerciseChannelHeartbeat = pikkuScenarioStep<void, void>({
  name: 'exerciseChannelHeartbeat',
  description: 'Send regular reads, then wait for a native idle ping',
  default: async (_services, _input, { scenarioStep }) => {
    const editor = editorFor(scenarioStep.runId)
    const before = editor.pings
    for (let i = 0; i < 8; i++) {
      editor.actions.send('read', {})
      await editor.reply('read')
      await wait(40)
    }
    assert.equal(editor.pings, before)
    assert.ok(
      await pollUntil(() => (editor.pings > before ? true : undefined), {
        timeoutMs: 1500,
        intervalMs: 20,
      })
    )
  },
})

export const stopChannelPongs = pikkuScenarioStep<
  void,
  { pings: number; live: boolean; frames: number; code: number }
>({
  name: 'stopChannelPongs',
  description:
    'Open two plain sockets with resumption disabled and withhold pongs on one',
  default: async (_services, _input, { scenarioStep }) => {
    const url = socketUrl(requireScenarioEnv(scenarioStep).apiUrl, '/heartbeat')
    const live = new WebSocket(url)
    const silent = new WebSocket(url, { autoPong: false })
    let pings = 0,
      frames = 0
    silent.on('ping', () => pings++)
    live.on('message', () => frames++)
    try {
      const [code] = await once(silent, 'close', {
        signal: AbortSignal.timeout(3500),
      })
      await wait(300)
      return { code, pings, live: live.readyState === WebSocket.OPEN, frames }
    } finally {
      silent.terminate()
      live.close()
    }
  },
})

export const checkChannelTimeout = pikkuScenarioStep<
  { pings: number; live: boolean; frames: number; code: number },
  void
>({
  name: 'checkChannelTimeout',
  description:
    'Only the responsive socket survives and no heartbeat leaks into application messages',
  default: async (_services, { pings, live, frames, code }) => {
    assert.equal(code, 1011)
    assert.ok(pings > 0)
    assert.equal(live, true)
    assert.equal(frames, 0)
  },
})

export const stallChannelHandshake = pikkuScenarioStep<void, { code: number }>({
  name: 'stallChannelHandshake',
  description: 'Answer native pings but leave the resume handshake unfinished',
  default: async (_services, _input, { scenarioStep }) => {
    const url = socketUrl(
      requireScenarioEnv(scenarioStep).apiUrl,
      '/short-session'
    )
    const socket = new WebSocket(url, {
      headers: {
        'x-user-id': crypto.randomUUID(),
        'x-session-id': crypto.randomUUID(),
      },
    })
    try {
      const signal = AbortSignal.timeout(5000)
      const [hello] = await once(socket, 'message', { signal })
      assert.equal(String(hello), '\u001epikku:hello')
      const [code] = await once(socket, 'close', { signal })
      return { code }
    } finally {
      socket.terminate()
    }
  },
})

export const checkHandshakeTimeout = pikkuScenarioStep<{ code: number }, void>({
  name: 'checkHandshakeTimeout',
  description: 'A negotiation timeout permits a client retry',
  default: async (_services, { code }) => {
    assert.equal(code, 1011)
  },
})
