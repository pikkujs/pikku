import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { InMemoryAgentRunStateService } from '../../../src/services/in-memory-agent-run-state-service.js'
import { PikkuSessionService } from '../../../src/services/user-session-service.js'
import { ConsoleLogger } from '../../../src/services/logger-console.js'
import { LocalVariablesService } from '../../../src/services/local-variables.js'
import { LocalSecretService } from '../../../src/services/local-secrets.js'
import type { AgentStorageService } from '../../../src/services/agent-storage-service.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'
import { unsupportedChannelRemote } from '../../../src/wirings/channel/channel-rpc.types.js'
import {
  enableScoreSnapshots,
  getScoreSnapshot,
  resetScoreSnapshots,
} from '../../../src/wirings/agent-scorer/agent-scorer-snapshots.js'
import { isRunInterruptible } from '../../../src/wirings/agent/agent-interrupt.js'
import { streamAgent } from '../../../src/wirings/agent/agent-stream.js'
import type {
  AgentStreamChannel,
  AgentStreamEvent,
  CoreAgent,
  PikkuAgentMiddlewareHooks,
} from '../../../src/wirings/agent/agent.types.js'

beforeEach(() => {
  resetPikkuState()
  enableScoreSnapshots()
})

afterEach(() => {
  resetScoreSnapshots()
  resetPikkuState()
})

const input = { message: 'Hello', threadId: 'one', resourceId: 'viewer' }
const usage = { inputTokens: 7, outputTokens: 3, model: 'local/responder' }

async function runStream({
  hook,
  agentStorage,
  disconnect,
}: {
  hook?: PikkuAgentMiddlewareHooks
  agentStorage?: AgentStorageService
  disconnect?: Error
} = {}) {
  const agent = {
    name: 'responder',
    model: 'local/responder',
    goal: 'Greet the caller',
    auth: false,
    description: 'Greeting',
    agentMiddleware: hook ? [hook] : [],
  } satisfies CoreAgent
  pikkuState(null, 'agent', 'agentsMeta').responder = {
    name: agent.name,
    model: agent.model,
    goal: agent.goal,
    auth: agent.auth,
    description: agent.description,
    inputSchema: null,
    outputSchema: null,
    workingMemorySchema: null,
  }
  pikkuState(null, 'agent', 'agents').set(agent.name, agent)
  const runs = new InMemoryAgentRunStateService()
  const services: CoreSingletonServices = {
    config: {},
    logger: new ConsoleLogger(),
    variables: new LocalVariablesService(),
    secrets: new LocalSecretService(),
    agentRunState: runs,
    agentStorage,
    agentRunner: {
      async run() {
        throw new Error('Expected streaming')
      },
      async stream(_params, channel) {
        await channel.send({ type: 'text-delta', text: 'Hello' })
        await channel.send({
          type: 'usage',
          tokens: { input: 5, output: 1 },
          model: 'local/initial',
        })
        await channel.send({
          type: 'usage',
          tokens: { input: 2, output: 2 },
          model: usage.model,
        })
        return {
          text: 'Hello',
          toolCalls: [],
          toolResults: [],
          usage,
          finishReason: 'stop',
        }
      },
    },
  }
  pikkuState(null, 'package', 'singletonServices', services)
  const events: AgentStreamEvent[] = []
  let closes = 0
  let statusOnDone: string | undefined
  const channel: AgentStreamChannel = {
    channelId: 'turn',
    openingData: undefined,
    state: 'open',
    send: async (event) => {
      events.push(event)
      if (event.type === 'done') {
        const [run] = await runs.getRunsByThread(input.threadId)
        statusOnDone = run?.status
        if (disconnect) throw disconnect
      }
    },
    close: () => {
      closes++
    },
    sendBinary: () => {},
    setState: () => {},
    getState: () => undefined,
    clearState: () => {},
    remote: unsupportedChannelRemote,
  }
  const sessionService = new PikkuSessionService()
  sessionService.setInitial({ userId: input.resourceId })
  const result = streamAgent(agent.name, input, channel, { sessionService })
  let text: string | undefined
  if (disconnect) await assert.rejects(result, (error) => error === disconnect)
  else text = await result
  const [run] = await runs.getRunsByThread(input.threadId)
  assert.ok(run)
  assert.equal(isRunInterruptible(run.runId), false)
  assert.equal(closes, 1)
  assert.equal(events.filter((event) => event.type === 'done').length, 1)
  assert.equal(events.at(-1)?.type, 'done')
  assert.equal(statusOnDone, run.status)
  return { events, run, text, snapshot: getScoreSnapshot(run.runId) }
}

describe('streaming agent completion', () => {
  test('usage belongs to the run even without conversation storage', async () => {
    const { run, snapshot } = await runStream()
    assert.equal(run.status, 'completed')
    assert.deepEqual(run.usage, usage)
    assert.deepEqual(snapshot?.usage, usage)
  })
  test('the score includes the last text flushed by middleware', async () => {
    const { text, snapshot, events } = await runStream({
      hook: {
        async modifyOutputStream(_, { event, emit }) {
          if (event.type === 'done')
            await emit({ type: 'text-delta', text: ' world' })
          return event
        },
      },
    })
    assert.equal(text, 'Hello world')
    assert.equal(snapshot?.output, text)
    assert.deepEqual(events.at(-2), { type: 'text-delta', text: ' world' })
  })
  test('a rejected final hook cannot complete a run or leave a grade', async () => {
    const { run, snapshot, events } = await runStream({
      hook: {
        async modifyOutputStream(_, { event, emit }) {
          if (event.type !== 'done') return event
          await emit(event)
          throw new Error('flush failed')
        },
      },
    })
    assert.equal(run.status, 'failed')
    assert.equal(run.errorMessage, 'flush failed')
    assert.equal(snapshot, undefined)
    assert.deepEqual(events.at(-2), { type: 'error', message: 'flush failed' })
  })
  test('losing the client on done cannot undo a recorded completion', async () => {
    const { run, snapshot } = await runStream({
      disconnect: new Error('client closed'),
    })
    assert.equal(run.status, 'completed')
    assert.equal(snapshot?.output, 'Hello')
  })
  test('a failed user message write releases the run before the first step', async () => {
    const now = new Date()
    const { run, snapshot, events } = await runStream({
      agentStorage: {
        getThread: async (id) => ({
          id,
          resourceId: input.resourceId,
          createdAt: now,
          updatedAt: now,
        }),
        createThread: async () => {
          throw new Error('Thread already exists')
        },
        getThreads: async () => [],
        deleteThread: async () => {},
        getMessages: async () => [],
        saveMessages: async () => {
          throw new Error('message store unavailable')
        },
        getWorkingMemory: async () => null,
        saveWorkingMemory: async () => {},
      },
    })
    assert.equal(run.status, 'failed')
    assert.equal(run.errorMessage, 'message store unavailable')
    assert.equal(snapshot, undefined)
    assert.deepEqual(
      events.map((event) => event.type),
      ['error', 'done']
    )
  })
})
