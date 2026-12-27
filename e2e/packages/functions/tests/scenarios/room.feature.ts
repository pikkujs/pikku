import { pikkuFeature, pikkuScenario } from '#pikku/scenario'
import { closeRoomEditors } from './room-editors.js'

export const roomMembership = pikkuScenario({
  title: 'Membership follows the channel, including two tabs for one user',
  tags: ['rooms'],
  after: closeRoomEditors,
  func: async (_services, _input, { scenario }) => {
    await scenario.given('an editor watching a sheet', 'watchSheetMembers')
    await scenario.when(
      'another editor and a second tab join',
      'joinSheetEditors'
    )
    await scenario.then(
      'snapshots and leave events agree across channels',
      'checkSheetMembers'
    )
  },
})

export const roomAccess = pikkuScenario({
  title: 'A sheet is isolated by organization, permission and scope',
  tags: ['rooms'],
  after: closeRoomEditors,
  func: async (_services, _input, { scenario }) => {
    await scenario.given('an editor watching a sheet', 'watchSheetMembers')
    await scenario.then(
      'other tenants and unauthorized joins reveal no members',
      'checkSheetAccess'
    )
  },
})

export const roomRecovery = pikkuScenario({
  title: 'A member resumes in place and loses access on scope revocation',
  tags: ['rooms'],
  after: closeRoomEditors,
  func: async (_services, _input, { scenario }) => {
    await scenario.given('an editor watching a sheet', 'watchSheetMembers')
    await scenario.when(
      'another editor and a second tab join',
      'joinSheetEditors'
    )
    await scenario.then(
      'reconnect preserves identity and rechecks access',
      'checkSheetRecovery'
    )
  },
})

export const roomExpiry = pikkuScenario({
  title: 'The channel heartbeat controls the lifetime of a disconnected member',
  tags: ['rooms'],
  after: closeRoomEditors,
  func: async (_services, _input, { scenario }) => {
    await scenario.given('an editor watching a sheet', 'watchSheetMembers')
    await scenario.then(
      'an ordinary disconnect leaves immediately',
      'checkSheetDisconnect',
      { resume: false }
    )
    await scenario.then(
      'a resumable channel leaves at expiry',
      'checkSheetDisconnect',
      { resume: true }
    )
  },
})

export const roomLocations = pikkuScenario({
  title:
    'Named locations belong to one member and survive a short interruption',
  tags: ['rooms'],
  after: closeRoomEditors,
  func: async (_services, _input, { scenario }) => {
    await scenario.given('an editor watching a sheet', 'watchSheetMembers')
    await scenario.when(
      'another editor and a second tab join',
      'joinSheetEditors'
    )
    await scenario.then(
      'the peer can edit only its own validated locations',
      'checkRoomLocations'
    )
    await scenario.then(
      'selections survive a short reconnect and disappear on leave',
      'checkResumedLocations'
    )
  },
})

export const roomCursor = pikkuScenario({
  title: 'Share the latest cursor while connected',
  tags: ['rooms'],
  after: closeRoomEditors,
  func: async (_services, _input, { scenario }) => {
    await scenario.given('an editor watching a sheet', 'watchSheetMembers')
    await scenario.when(
      'another editor and a second tab join',
      'joinSheetEditors'
    )
    await scenario.then(
      'only the latest validated cursor reaches other members',
      'checkRoomCursor'
    )
    await scenario.then(
      'the pointer disappears on disconnect',
      'checkCursorDisconnect'
    )
  },
})

export const roomLocks = pikkuScenario({
  title: 'Coordinate edits with renewable room locks',
  tags: ['rooms'],
  after: closeRoomEditors,
  func: async (_services, _input, { scenario }) => {
    await scenario.given('an editor watching a sheet', 'watchSheetMembers')
    await scenario.when(
      'another editor and a second tab join',
      'joinSheetEditors'
    )
    await scenario.then(
      'contention and stale releases respect ownership',
      'checkRoomLocks'
    )
    await scenario.then(
      'unexpired locks survive a successful resume',
      'checkResumedLocks'
    )
    await scenario.then(
      'unattended locks expire before the channel deadline',
      'checkExpiredLocks'
    )
  },
})

export const roomFeature = pikkuFeature({
  name: 'Local channel rooms',
  description: 'Share authenticated channel membership across editor sockets',
  tags: ['rooms'],
  scenarios: [
    roomMembership,
    roomAccess,
    roomRecovery,
    roomLocks,
    roomCursor,
    roomLocations,
    roomExpiry,
  ],
})
