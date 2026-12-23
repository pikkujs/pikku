import { pikkuFeature, pikkuScenario } from '#pikku/scenario'
import { closeEditor } from './channel-client.js'

export const resumeAfterDrop = pikkuScenario({
  title: 'An interruption preserves state and subscriptions',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given(
      'an editor with a live subscription',
      'openChannelEditor'
    )
    await scenario.when('the connection drops', 'interruptEditor', {})
    await scenario.then('the editor recovers', 'checkEditorRecovery', original)
  },
})

export const resumeAfterRevocation = pikkuScenario({
  title: 'A revoked topic stays inaccessible after reconnect',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given(
      'a subscribed editor',
      'openChannelEditor'
    )
    await scenario.when(
      'the subscriber loses access before disconnecting',
      'interruptEditor',
      { revoke: true }
    )
    await scenario.then(
      'only authorized state returns',
      'checkEditorRecovery',
      { channelId: original.channelId, subscribed: false }
    )
  },
})

export const resumeAfterRestart = pikkuScenario({
  title: 'The editor reconnects to a replacement server',
  tags: ['channel-resume', 'test-fixture'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given(
      'an editor with persisted state',
      'openChannelEditor'
    )
    await scenario.when('the server crashes and restarts', 'restartServer')
    await scenario.then(
      'the editor recovers from storage',
      'checkEditorRecovery',
      original
    )
  },
})

export const editorIdlePing = pikkuScenario({
  title: 'Busy sockets skip pings and idle sockets stay connected',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given('a live editor', 'openChannelEditor')
    await scenario.when(
      'the client sends messages and then goes idle',
      'exerciseChannelHeartbeat'
    )
    await scenario.when('the socket drops', 'interruptEditor', {})
    await scenario.then(
      'the same channel returns',
      'checkEditorRecovery',
      original
    )
  },
})

export const handshakeTimeout = pikkuScenario({
  title: 'A stalled resume handshake closes with a retryable code',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const result = await scenario.when(
      'an authenticated socket ignores the handshake',
      'stallChannelHandshake'
    )
    await scenario.then(
      'the server permits reconnecting',
      'checkHandshakeTimeout',
      result
    )
  },
})

export const heartbeatWithoutResume = pikkuScenario({
  title: 'An ordinary WebSocket times out when pongs stop',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const result = await scenario.when(
      'a client stops responding to pings',
      'stopChannelPongs'
    )
    await scenario.then(
      'only the silent client closes',
      'checkChannelTimeout',
      result
    )
  },
})

export const checkLeave = pikkuScenario({
  title: 'Explicit close invalidates the key',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given('a live channel', 'openChannelEditor')
    await scenario.when('the client explicitly leaves', 'endEditorConnection', {
      mode: 'leave',
    })
    await scenario.then(
      'the old state stays private',
      'expectFreshChannel',
      original
    )
  },
})

export const checkExpiry = pikkuScenario({
  title: 'An abandoned socket expires at its last activity deadline',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given('a live channel', 'saveShortSession')
    await scenario.when('the socket drops and expires', 'endEditorConnection', {
      mode: 'expiry',
    })
    await scenario.then(
      'the old state stays private',
      'expectFreshChannel',
      original
    )
  },
})

export const checkLogout = pikkuScenario({
  title: 'Clearing the session closes the connection and invalidates the key',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given('a live channel', 'openChannelEditor')
    await scenario.when('the login is revoked', 'endEditorConnection', {
      mode: 'logout',
    })
    await scenario.then(
      'the old state stays private',
      'expectFreshChannel',
      original
    )
  },
})

export const checkIdentity = pikkuScenario({
  title: 'A different user cannot claim the channel',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given('a live channel', 'openChannelEditor')
    await scenario.when('the socket drops', 'endEditorConnection', {
      mode: 'drop',
    })
    await scenario.then('the old state stays private', 'expectFreshChannel', {
      channelId: original.channelId,
      change: 'user',
    })
  },
})

export const checkNewLogin = pikkuScenario({
  title: 'A different login by the same user starts fresh',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given('a live channel', 'openChannelEditor')
    await scenario.when('the socket drops', 'endEditorConnection', {
      mode: 'drop',
    })
    await scenario.then('the old state stays private', 'expectFreshChannel', {
      channelId: original.channelId,
      change: 'login',
    })
  },
})

export const checkRace = pikkuScenario({
  title: 'Only one simultaneous claimant recovers the channel',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given('a live channel', 'openChannelEditor')
    await scenario.when('the socket drops', 'endEditorConnection', {
      mode: 'drop',
    })
    await scenario.then(
      'one claimant wins',
      'expectSingleChannelOwner',
      original
    )
  },
})

export const checkNoAuth = pikkuScenario({
  title: 'A key alone cannot authenticate a connection',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const original = await scenario.given('a live editor', 'openChannelEditor')
    await scenario.when(
      'another socket presents its key without logging in',
      'presentKeyWithoutLogin'
    )
    await scenario.then(
      'the original editor retains ownership',
      'checkOriginalEditor',
      original
    )
  },
})

export const checkNoLoginId = pikkuScenario({
  title:
    'An authenticated user without a stable login ID gets an ordinary socket',
  tags: ['channel-resume'],
  after: closeEditor,
  func: async (_services, _input, { scenario }) => {
    const result = await scenario.when(
      'a login has no ID',
      'openWithoutStableLogin'
    )
    await scenario.then(
      'the socket receives no key',
      'expectNoChannelKey',
      result
    )
  },
})

export const channelResumeFeature = pikkuFeature({
  name: 'Channel resumption',
  description:
    'Recover authenticated editor state and reauthorize subscriptions',
  tags: ['channel-resume'],
  scenarios: [
    resumeAfterDrop,
    resumeAfterRevocation,
    editorIdlePing,
    heartbeatWithoutResume,
    handshakeTimeout,
    checkLeave,
    checkExpiry,
    checkLogout,
    checkIdentity,
    checkNewLogin,
    checkRace,
    checkNoAuth,
    checkNoLoginId,
    resumeAfterRestart,
  ],
})
