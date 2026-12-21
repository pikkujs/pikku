import { InMemoryAgentRunStateService } from '@pikku/core/services'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runAgent } from '@pikku/core/agent'
import { pikkuState } from '@pikku/core/state'
import { VercelAgentRunner } from '@pikku/ai-vercel'
import { MockLanguageModelV4 } from 'ai/test'
import './.pikku/pikku-bootstrap.gen.js'
import { createConfig, createSingletonServices } from './src/services.js'
import { executions } from './src/assistant.js'

test('a generated agent admits each step and executes one tool exactly once', async () => {
  const events: string[] = []
  const runner = new VercelAgentRunner({
    fixture: (modelId: string) =>
      new MockLanguageModelV4({
        modelId,
        provider: 'fixture',
        doGenerate: async () => {
          events.push('dispatch')
          const tool = !executions
          return {
            warnings: [],
            finishReason: {
              unified: tool ? 'tool-calls' : 'stop',
              raw: undefined,
            },
            usage: {
              inputTokens: {
                total: 9,
                noCache: 9,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
            content: tool
              ? [
                  {
                    type: 'tool-call',
                    toolCallId: 'first',
                    toolName: 'checkStock',
                    input: '{}',
                  },
                ]
              : [{ type: 'text', text: 'Stock confirmed' }],
          }
        },
      }),
  }).withMetering({
    async authorize(request) {
      events.push(request.model)
      assert.equal(request.upstreamModel, 'approved')
      return {
        async settle(evidence) {
          events.push(evidence.outcome)
          assert.equal(evidence.usage?.inputTokens, 9)
        },
      }
    },
  })
  const services = await createSingletonServices(await createConfig(), {
    agentRunner: runner,
    agentRunState: new InMemoryAgentRunStateService(),
  })
  pikkuState(null, 'package', 'singletonServices', services)
  const result = await runAgent(
    'stockAssistant',
    { message: 'Any left?', resourceId: 'shop', threadId: 'customer' },
    {}
  )
  assert.equal(result.text, 'Stock confirmed')
  assert.equal(executions, 1)
  assert.deepEqual(
    events,
    Array(2).fill(['fixture/approved', 'dispatch', 'completed']).flat()
  )
})
