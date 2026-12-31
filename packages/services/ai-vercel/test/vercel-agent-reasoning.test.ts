import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { MockLanguageModelV4 } from 'ai/test'
import { simulateReadableStream } from 'ai'
import { VercelAgentRunner } from '../src/vercel-agent-runner.js'

describe('streamed reasoning', () => {
  test('reaches the channel with its text', async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'reasoning-start', id: 'r' },
            { type: 'reasoning-delta', id: 'r', delta: 'let me ' },
            { type: 'reasoning-delta', id: 'r', delta: 'think' },
            { type: 'reasoning-end', id: 'r' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 0, reasoning: 1 },
              },
            },
          ],
        }) as never,
      }),
    })
    const sent: Array<{ type: string; text?: string }> = []

    await new VercelAgentRunner({
      proxy: { languageModel: () => model },
    }).stream(
      {
        model: 'proxy/gpt-test',
        instructions: '',
        messages: [
          { id: 'm', role: 'user', content: 'hi', createdAt: new Date() },
        ],
        tools: [],
        maxSteps: 1,
        toolChoice: 'auto',
      },
      { send: (event: never) => sent.push(event), close: () => {} } as never
    )

    assert.deepEqual(
      sent.filter((e) => e.type === 'reasoning-delta').map((e) => e.text),
      ['let me ', 'think']
    )
  })
})
