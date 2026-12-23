import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import {
  pikkuFeature,
  pikkuScenario,
  pikkuScenarioStep,
} from '#pikku/scenarios'

export type Result = {
  sameId?: boolean
  value?: number | null
  subscribed?: boolean
  winners?: number
  fresh?: number
}

export const interruptChannel = pikkuScenarioStep<
  {
    failure:
      | 'restart'
      | 'drop'
      | 'revoked'
      | 'leave'
      | 'race'
      | 'identity'
      | 'expiry'
      | 'heartbeat'
    adapter?: 'ws' | 'uws' | 'bun'
  },
  Result
>({
  name: 'interruptChannel',
  description:
    'Interrupt an authenticated WebSocket with state and a live subscription',
  default: async (_services, { failure, adapter }) => {
    const fixture = resolve('../../e2e/tests/channel-resume/journey.mjs')
    const { stdout } = await promisify(execFile)(
      'node',
      [fixture, failure, adapter ?? 'ws'],
      { timeout: 30000 }
    )
    return JSON.parse(stdout)
  },
})
export const retainsChannel = pikkuScenarioStep<Result, void>({
  name: 'retainsChannel',
  description:
    'Checks the original channel ID, saved value and authorized subscription',
  default: async (_services, result) => {
    if (!result.sameId || result.value !== 42 || !result.subscribed) {
      throw new Error('Failed to restore channel: ' + JSON.stringify(result))
    }
  },
})
export const resumeAfterDrop = pikkuScenario({
  title: 'A dropped socket reconnects to the same channel',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const resumed = await scenario.when(
      'the connection drops',
      'interruptChannel',
      { failure: 'drop' }
    )
    await scenario.then('the channel is restored', 'retainsChannel', resumed)
  },
})
export const resumeBun = pikkuScenario({
  title: 'Bun resumes an interrupted channel',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const resumed = await scenario.when(
      'the connection drops',
      'interruptChannel',
      { failure: 'drop', adapter: 'bun' }
    )
    await scenario.then('the channel is restored', 'retainsChannel', resumed)
  },
})
export const resumeUws = pikkuScenario({
  title: 'uWebSockets.js resumes an interrupted channel',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const resumed = await scenario.when(
      'the connection drops',
      'interruptChannel',
      { failure: 'drop', adapter: 'uws' }
    )
    await scenario.then('the channel is restored', 'retainsChannel', resumed)
  },
})
export const resumeAfterRestart = pikkuScenario({
  title: 'A replacement server recovers a live channel from persistent storage',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const resumed = await scenario.when(
      'the WebSocket server restarts',
      'interruptChannel',
      { failure: 'restart' }
    )
    await scenario.then('the channel is restored', 'retainsChannel', resumed)
  },
})
export const refusesRevokedSubscription = pikkuScenarioStep<Result, void>({
  name: 'refusesRevokedSubscription',
  description:
    'Checks that the channel survived and no longer receives the protected topic',
  default: async (_services, result) => {
    if (!result.sameId || result.value !== 42 || result.subscribed)
      throw new Error('Unexpected permissions after resume')
  },
})
export const resumeAfterRevocation = pikkuScenario({
  title: 'A revoked topic stays inaccessible after reconnect',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const resumed = await scenario.when(
      'the subscriber loses access before a disconnect',
      'interruptChannel',
      { failure: 'revoked' }
    )
    await scenario.then(
      'no protected events arrive after reconnect',
      'refusesRevokedSubscription',
      resumed
    )
  },
})
export const freshChannel = pikkuScenarioStep<Result, void>({
  name: 'freshChannel',
  description: 'Checks that a rejected ticket yields a new empty channel',
  default: async (_services, result) => {
    if (result.winners !== 0 || result.fresh !== 1)
      throw new Error('Expected only a fresh channel')
  },
})
export const singleClaim = pikkuScenarioStep<Result, void>({
  name: 'singleClaim',
  description: 'Checks only one transport owns the previous channel',
  default: async (_services, result) => {
    if (result.winners !== 1 || result.fresh !== 1)
      throw new Error('Expected exactly one successful claim')
  },
})
export const checkLeave = pikkuScenario({
  title: 'Channel resumption when the user closes the channel explicitly',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const result = await scenario.when(
      'the user closes the channel explicitly',
      'interruptChannel',
      { failure: 'leave' }
    )
    await scenario.then(
      'verify the resulting ownership',
      'freshChannel',
      result
    )
  },
})
export const checkRace = pikkuScenario({
  title: 'Channel resumption when two transports claim the same ticket',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const result = await scenario.when(
      'two transports claim the same ticket',
      'interruptChannel',
      { failure: 'race' }
    )
    await scenario.then('verify the resulting ownership', 'singleClaim', result)
  },
})
export const checkExpiry = pikkuScenario({
  title: 'Channel resumption when the heartbeat timeout has passed',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const result = await scenario.when(
      'the heartbeat timeout has passed',
      'interruptChannel',
      { failure: 'expiry' }
    )
    await scenario.then(
      'verify the resulting ownership',
      'freshChannel',
      result
    )
  },
})
export const checkIdentity = pikkuScenario({
  title: 'Channel resumption when a second user presents the ticket',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const result = await scenario.when(
      'a second user presents the ticket',
      'interruptChannel',
      { failure: 'identity' }
    )
    await scenario.then(
      'verify the resulting ownership',
      'freshChannel',
      result
    )
  },
})
export const checkHeartbeat = pikkuScenario({
  title:
    'Channel resumption when the client sends regular messages and then goes idle',
  tags: ['channel-resume'],
  func: async (_services, _input, { scenario }) => {
    const result = await scenario.when(
      'the client sends regular messages and then goes idle',
      'interruptChannel',
      { failure: 'heartbeat' }
    )
    await scenario.then(
      'verify the resulting ownership',
      'retainsChannel',
      result
    )
  },
})
export const channelResumeFeature = pikkuFeature({
  name: 'Channel resumption',
  description: 'Keep authorized channel state through interruptions',
  tags: ['channel-resume'],
  scenarios: [
    resumeAfterDrop,
    resumeBun,
    resumeUws,
    resumeAfterRestart,
    resumeAfterRevocation,
    checkLeave,
    checkRace,
    checkExpiry,
    checkIdentity,
    checkHeartbeat,
  ],
})
