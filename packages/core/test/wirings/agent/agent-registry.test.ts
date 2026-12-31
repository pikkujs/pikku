import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  resetPikkuState,
  pikkuState,
  setSingletonServices,
} from '../../../src/pikku-state.js'
import {
  addAgent,
  approveAgent,
  getAgents,
  getAgentsMeta,
} from '../../../src/wirings/agent/agent-registry.js'
import { clearPermissionsCache } from '../../../src/permissions.js'
import {
  ForbiddenError,
  MissingScopeError,
} from '../../../src/errors/errors.js'
import { InMemoryAgentRunStateService } from '../../../src/services/in-memory-agent-run-state-service.js'
import type { CoreAgent } from '../../../src/wirings/agent/agent.types.js'
import type { CoreUserSession } from '../../../src/types/core.types.js'

/** An approval expiry far enough ahead that no test outlives it. */
const LIVE = new Date(Date.now() + 60 * 60 * 1000)

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
} as any

const registerAgent = (
  agentName: string,
  overrides: Partial<CoreAgent> = {}
) => {
  const agent = {
    name: agentName,
    description: `${agentName} description`,
    goal: `${agentName} goal`,
    model: 'test/test-model',
    ...overrides,
  } as CoreAgent
  pikkuState(null, 'agent', 'agents').set(agentName, agent)
  pikkuState(null, 'agent', 'agentsMeta')[agentName] = { ...agent } as any
  return agent
}

const sessionService = (session: CoreUserSession | undefined) =>
  ({
    get: () => session,
    setInitial: () => {},
    sessionChanged: false,
  }) as any

beforeEach(() => {
  resetPikkuState()
  clearPermissionsCache()
  setSingletonServices({ logger } as any)
})

describe('addAgent', () => {
  test('skips registration when metadata is missing and warns', () => {
    const warnings: string[] = []
    const originalWarn = console.warn
    console.warn = (message?: any) => {
      warnings.push(String(message))
    }

    try {
      addAgent('missing-agent', {
        name: 'missing-agent',
        description: 'desc',
        goal: 'goal',
        instructions: 'help',
        model: 'model',
      } as any)
    } finally {
      console.warn = originalWarn
    }

    assert.equal(getAgents().has('missing-agent'), false)
    assert.match(warnings[0], /Skipping AI agent 'missing-agent'/)
  })

  test('adds agents when metadata exists and rejects duplicates', () => {
    pikkuState(null, 'agent', 'agentsMeta').assistant = {
      name: 'assistant',
      description: 'desc',
      goal: 'goal',
    } as any

    addAgent('assistant', {
      name: 'assistant',
      description: 'desc',
      goal: 'goal',
      instructions: 'help',
      model: 'model',
    } as any)

    assert.equal(getAgents().get('assistant')?.name, 'assistant')
    assert.throws(
      () =>
        addAgent('assistant', {
          name: 'assistant',
          description: 'desc',
          goal: 'goal',
          instructions: 'help',
          model: 'model',
        } as any),
      {
        message: 'AI agent already exists: assistant',
      }
    )
  })
})

describe('approveAgent', () => {
  const ownerParams = {
    sessionService: sessionService({ userId: 'resource-1' } as CoreUserSession),
  } as any

  test('throws when run state service is missing, run is missing, or run is not suspended', async () => {
    registerAgent('agent')

    await assert.rejects(() => approveAgent(null as any, 'run-1', []), {
      message: 'AgentRunStateService not available',
    })

    await assert.rejects(
      () =>
        approveAgent(
          {
            getRun: async () => null,
            updateRun: async () => {},
          } as any,
          'run-1',
          [],
          ownerParams
        ),
      {
        message: 'Run not found: run-1',
      }
    )

    await assert.rejects(
      () =>
        approveAgent(
          {
            getRun: async () => ({
              runId: 'run-1',
              agentName: 'agent',
              threadId: 'thread-1',
              resourceId: 'resource-1',
              status: 'completed',
              usage: {
                inputTokens: 0,
                outputTokens: 0,
                model: 'test/test-model',
              },
              createdAt: new Date(),
              updatedAt: new Date(),
            }),
            updateRun: async () => {},
          } as any,
          'run-1',
          [],
          ownerParams
        ),
      {
        message: 'Run is not suspended: completed',
      }
    )
  })

  test('marks run resumed when at least one approval is granted', async () => {
    registerAgent('assistant')
    const updates: any[] = []
    const result = await approveAgent(
      {
        getRun: async () => ({
          runId: 'run-2',
          agentName: 'assistant',
          threadId: 'thread-1',
          resourceId: 'resource-1',
          status: 'suspended',
          pendingApprovals: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'a',
              args: {},
              expiresAt: LIVE,
            },
            {
              type: 'tool-call',
              toolCallId: 'call-2',
              toolName: 'b',
              args: {},
              expiresAt: LIVE,
            },
          ],
          usage: { inputTokens: 0, outputTokens: 0, model: 'test/test-model' },
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
        updateRun: async (_runId: string, patch: any) => {
          updates.push(patch)
        },
      } as any,
      'run-2',
      [
        { toolCallId: 'call-1', approved: true },
        { toolCallId: 'call-3', approved: false },
      ],
      ownerParams
    )

    assert.deepEqual(updates, [
      {
        status: 'running',
        pendingApprovals: [
          {
            type: 'tool-call',
            toolCallId: 'call-2',
            toolName: 'b',
            args: {},
            expiresAt: LIVE,
          },
        ],
      },
    ])
    assert.deepEqual(result, {
      status: 'resumed',
      runId: 'run-2',
      approved: ['call-1'],
      rejected: ['call-3'],
      remainingApprovals: 1,
    })
  })

  test('a denied tool call cannot be approved afterwards', async () => {
    registerAgent('assistant')
    const agentRunState = new InMemoryAgentRunStateService()
    const runId = await agentRunState.createRun({
      agentName: 'assistant',
      threadId: 'thread-1',
      resourceId: 'resource-1',
      status: 'suspended',
      suspendReason: 'approval',
      pendingApprovals: [
        {
          type: 'tool-call',
          toolCallId: 'call-1',
          toolName: 'refund',
          args: {},
          expiresAt: LIVE,
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0, model: 'test/test-model' },
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    await approveAgent(
      agentRunState,
      runId,
      [{ toolCallId: 'call-1', approved: false }],
      ownerParams
    )

    assert.deepEqual((await agentRunState.getRun(runId))?.pendingApprovals, [])
    assert.equal(
      await agentRunState.resolveApproval({
        runId,
        toolCallId: 'call-1',
        status: 'approved',
      }),
      false
    )
  })

  test('keeps run suspended when nothing is approved', async () => {
    registerAgent('assistant')
    const updates: any[] = []
    const result = await approveAgent(
      {
        getRun: async () => ({
          runId: 'run-3',
          agentName: 'assistant',
          threadId: 'thread-1',
          resourceId: 'resource-1',
          status: 'suspended',
          pendingApprovals: [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'a',
              args: {},
              expiresAt: LIVE,
            },
          ],
          usage: { inputTokens: 0, outputTokens: 0, model: 'test/test-model' },
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
        updateRun: async (_runId: string, patch: any) => {
          updates.push(patch)
        },
      } as any,
      'run-3',
      [{ toolCallId: 'call-1', approved: false }],
      ownerParams
    )

    assert.deepEqual(updates, [
      {
        status: 'suspended',
        pendingApprovals: [],
      },
    ])
    assert.deepEqual(result, {
      status: 'suspended',
      runId: 'run-3',
      approved: [],
      rejected: ['call-1'],
      remainingApprovals: 0,
    })
  })
})

describe('approveAgent authorization', () => {
  const suspendedRun = (agentName: string, resourceId: string) => ({
    runId: 'run-auth',
    agentName,
    threadId: 'thread-1',
    resourceId,
    status: 'suspended',
    pendingApprovals: [
      {
        type: 'tool-call',
        toolCallId: 'call-1',
        toolName: 'refund',
        args: {},
        expiresAt: LIVE,
      },
    ],
    usage: { inputTokens: 0, outputTokens: 0, model: 'test/test-model' },
    createdAt: new Date(),
    updatedAt: new Date(),
  })

  const runStateFor = (agentName: string, resourceId: string) => {
    const updates: any[] = []
    return {
      updates,
      agentRunState: {
        getRun: async () => suspendedRun(agentName, resourceId),
        updateRun: async (_runId: string, patch: any) => {
          updates.push(patch)
        },
      } as any,
    }
  }

  test('rejects when the run belongs to another session principal', async () => {
    registerAgent('owned-agent')
    const { updates, agentRunState } = runStateFor(
      'owned-agent',
      'user-a:default'
    )

    await assert.rejects(
      () =>
        approveAgent(
          agentRunState,
          'run-auth',
          [{ toolCallId: 'call-1', approved: true }],
          { sessionService: sessionService({ userId: 'user-b' }) } as any
        ),
      ForbiddenError
    )
    assert.deepEqual(updates, [], 'run state must not be mutated')
  })

  test('rejects when the agent permissions deny', async () => {
    registerAgent('denied-agent', {
      permissions: { denied: async () => false },
    } as Partial<CoreAgent>)
    const { updates, agentRunState } = runStateFor('denied-agent', 'u1')

    await assert.rejects(
      () =>
        approveAgent(
          agentRunState,
          'run-auth',
          [{ toolCallId: 'call-1', approved: true }],
          { sessionService: sessionService({ userId: 'u1' }) } as any
        ),
      ForbiddenError
    )
    assert.deepEqual(updates, [], 'run state must not be mutated')
  })

  test('rejects when a required scope is no longer held', async () => {
    registerAgent('scoped-agent', { scopes: ['admin:refund'] })
    const { updates, agentRunState } = runStateFor('scoped-agent', 'u1')

    await assert.rejects(
      () =>
        approveAgent(
          agentRunState,
          'run-auth',
          [{ toolCallId: 'call-1', approved: true }],
          {
            sessionService: sessionService({
              userId: 'u1',
              scopes: ['support'],
            }),
          } as any
        ),
      MissingScopeError
    )
    assert.deepEqual(updates, [])
  })

  test('rejects when auth is required and the session is gone', async () => {
    registerAgent('auth-agent', { auth: true })
    const { updates, agentRunState } = runStateFor('auth-agent', 'resource-1')

    await assert.rejects(
      () =>
        approveAgent(agentRunState, 'run-auth', [
          { toolCallId: 'call-1', approved: true },
        ]),
      ForbiddenError
    )
    assert.deepEqual(updates, [])
  })

  test('allows the owning session through the gate', async () => {
    registerAgent('owned-agent', { scopes: ['admin:refund'] })
    const { updates, agentRunState } = runStateFor(
      'owned-agent',
      'user-a:default'
    )

    const result = await approveAgent(
      agentRunState,
      'run-auth',
      [{ toolCallId: 'call-1', approved: true }],
      {
        sessionService: sessionService({
          userId: 'user-a',
          scopes: ['admin:refund'],
        }),
      } as any
    )

    assert.equal(result.status, 'resumed')
    assert.deepEqual(updates, [{ status: 'running', pendingApprovals: [] }])
  })
})

describe('getAgentsMeta', () => {
  test('returns the shared metadata registry', () => {
    const meta = getAgentsMeta()
    meta.assistant = { name: 'assistant' } as any
    assert.equal(
      pikkuState(null, 'agent', 'agentsMeta').assistant.name,
      'assistant'
    )
  })
})
