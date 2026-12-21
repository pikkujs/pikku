import type { AgentStreamEvent } from '@pikku/core/agent'
import { PikkuLocalChannelHandler } from '@pikku/core/channel/local'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import {
  VercelAgentRunner,
  type LanguageModelEvidence,
  type LanguageModelMeter,
} from '../src/index.js'

const meta = { id: 'chatcmpl-fixture', created: 123, model: 'fixture' }
const frame = (
  delta: Record<string, unknown>,
  finish_reason: string | null = null
) => ({ ...meta, choices: [{ index: 0, delta, finish_reason }] })
const input = frame({ content: 'hello' })
const end = frame({}, 'stop')
const tool = frame({
  tool_calls: [
    {
      index: 0,
      type: 'function',
      id: 'call',
      function: { name: 'lookup', arguments: '{"id":42}' },
    },
  ],
})
const finalTool = frame({}, 'tool_calls')
const totals = { prompt_tokens: 100, completion_tokens: 12, total_tokens: 112 }
const breakdown = (reads = 60, reasoning = 4) => ({
  ...totals,
  prompt_tokens_details: { cached_tokens: reads, cache_write_tokens: 10 },
  completion_tokens_details: { reasoning_tokens: reasoning },
})
const tail = (usage: Record<string, unknown> = breakdown()) => ({
  ...meta,
  choices: [],
  usage,
})
const channelHandler = new PikkuLocalChannelHandler<unknown, AgentStreamEvent>(
  'fixture',
  'test',
  {}
)
channelHandler.registerOnSend(() => {})
const channel = channelHandler.getChannel()
const messages = [
  { role: 'user' as const, id: '1', content: 'hi', createdAt: new Date() },
]

for (const kind of ['openai', 'compatible']) {
  function fixture(
    frames: unknown[],
    options: Partial<Awaited<ReturnType<LanguageModelMeter['authorize']>>> = {}
  ) {
    const events: LanguageModelEvidence[] = []
    let executions = 0
    let requests = 0
    const config = {
      name: 'fixture',
      apiKey: 'fixture',
      baseURL: 'https://fixture.invalid',
      includeUsage: true,
      fetch: async () => {
        requests++
        return new Response(
          frames.map((f) => 'data: ' + JSON.stringify(f) + '\n\n').join('') +
            'data: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } }
        )
      },
    }
    const runner = new VercelAgentRunner({
      test: () =>
        kind === 'openai'
          ? createOpenAI(config).chat('fixture')
          : createOpenAICompatible(config).chatModel('fixture'),
    }).withMetering({
      authorize: async () => ({
        ...options,
        settle: async (ev) => {
          events.push(ev)
        },
      }),
    })
    const run = () =>
      runner.stream(
        {
          instructions: 'test',
          model: 'test/fixture',
          messages,
          maxSteps: 1,
          toolChoice: 'auto',
          tools: [
            {
              name: 'lookup',
              description: 'lookup',
              inputSchema: {
                type: 'object',
                properties: { id: { type: 'integer' } },
                required: ['id'],
              },
              execute: async () => ++executions,
            },
          ],
        },
        channel
      )
    return {
      run,
      events,
      executions: () => executions,
      requests: () => requests,
    }
  }
  for (const [label, frames] of Object.entries({
    'late text': [input, end, frame({ content: 'after stop' })],
    'duplicate terminal': [input, end, end],
    'overwritten unknown terminal': [
      tool,
      frame({}, 'unrecognized'),
      finalTool,
    ],
    'tool with a stop finish': [tool, end],
    'tool truncated by length': [tool, frame({}, 'length')],
    'suffix after a complete tool': [
      tool,
      frame({
        tool_calls: [{ index: 0, function: { arguments: 'trailing' } }],
      }),
      finalTool,
    ],
    'two different choices': [
      input,
      {
        ...end,
        choices: [
          ...end.choices,
          { index: 1, delta: { content: 'other' }, finish_reason: 'stop' },
        ],
      },
    ],
    'tool terminal without a tool': [input, finalTool],
  })) {
    test(
      kind +
        ' rejects ' +
        label +
        ' before executing tools, keeping billable evidence',
      async () => {
        const f = fixture([...frames, tail()])
        await assert.rejects(f.run())
        assert.equal(f.executions(), 0)
        assert.equal(f.requests(), 1)
        assert.equal(f.events.length, 1)
        assert.equal(f.events[0]?.outcome, 'failed')
        assert.equal(f.events[0]?.usage?.inputTokens, 100)
      }
    )
  }
  for (const [label, a, b] of [
    ['reads', tail(), tail(breakdown(0))],
    ['reverse reads', tail(breakdown(0)), tail()],
    ['reasoning', tail(), tail(breakdown(60, 0))],
    ['omitted breakdown', tail(totals), tail()],
  ] as const) {
    test(
      kind + ' rejects contradictory ' + label + ' even with matching totals',
      async () => {
        const f = fixture([input, end, a, b])
        await f.run()
        assert.equal(f.events[0]?.error, 'conflicting_usage')
        assert.equal(f.events[0]?.usage, undefined)
        assert.equal(f.events[0]?.outcome, 'unresolved')
      }
    )
  }
  test(
    kind + ' distinguishes unknown cache and reasoning from explicit zeros',
    async () => {
      const missing = fixture([input, end, tail(totals)])
      await missing.run()
      assert.deepEqual(missing.events[0]?.usage, {
        inputTokens: 100,
        outputTokens: 12,
      })
      const zero = fixture([input, end, tail(breakdown(0, 0))])
      await zero.run()
      assert.deepEqual(zero.events[0]?.usage, {
        inputTokens: 100,
        outputTokens: 12,
        cacheReadTokens: 0,
        cacheWriteTokens: 10,
        uncachedTokens: 90,
        reasoningTokens: 0,
      })
    }
  )
  test(
    kind + ' accepts repeated identical usage without duplicate execution',
    async () => {
      const f = fixture([tool, finalTool, tail(), tail()])
      await f.run()
      assert.equal(f.executions(), 1)
      assert.equal(f.events.length, 1)
    }
  )
}
