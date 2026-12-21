import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOpenAI } from '@ai-sdk/openai'
import { VercelAgentRunner, type LanguageModelEvidence } from '../src/index.js'

const model = 'gpt-5'
const usage = {
  prompt_tokens: 100,
  completion_tokens: 12,
  total_tokens: 112,
  prompt_tokens_details: { cached_tokens: 60 },
  completion_tokens_details: { reasoning_tokens: 4 },
}
const chat = (delta: any = {}, finish_reason: any = null) => ({
  id: 'chatcmpl-fixture',
  object: 'chat.completion.chunk',
  created: 123,
  model,
  choices: [{ index: 0, delta, finish_reason }],
})
const tool = (index: number, args: string, start = false) =>
  chat({
    tool_calls: [
      {
        index,
        ...(start ? { id: 'call' + index, type: 'function' } : {}),
        function: { ...(start ? { name: 'lookup' } : {}), arguments: args },
      },
    ],
  })
const text = chat({ role: 'assistant', content: 'café🚒' })
const end = chat({}, 'stop'),
  tail = { ...chat(), choices: [], usage },
  done = '[DONE]'
const base = {
  object: 'response',
  id: 'resp_1',
  created_at: 123,
  model,
  output: [],
}
const created = {
  type: 'response.created',
  response: { ...base, status: 'in_progress' },
}
const complete = {
  type: 'response.completed',
  response: {
    ...base,
    status: 'completed',
    usage: {
      input_tokens: 100,
      output_tokens: 12,
      total_tokens: 112,
      input_tokens_details: { cached_tokens: 60 },
      output_tokens_details: { reasoning_tokens: 4 },
    },
  },
}
const cases = {
  chat: {
    normal: [text, end, tail, done],
    noUsage: [text, end, done],
    lateError: [
      text,
      end,
      {
        error: {
          message: 'failure',
          type: 'server_error',
          code: 'server_error',
        },
      },
      done,
    ],
    truncated: [text],
    doneOnly: [text, done],
    usageOnly: [text, tail, done],
    missingDone: [text, end, tail],
    unknown: [text, chat({}, 'surprise'), done],
    error: [
      text,
      {
        error: {
          message: 'provider broke',
          type: 'server_error',
          code: 'server_error',
        },
      },
      done,
    ],
    tools: [
      tool(0, '{"c', true),
      tool(1, '{"b', true),
      tool(0, '":1}'),
      tool(1, '":2}'),
      chat({}, 'tool_calls'),
      tail,
      done,
    ],
    brokenTool: [tool(0, '{"a":', true), chat({}, 'tool_calls'), tail, done],
    malformed: [text, '{bad json', end, tail, done],
  },
  responses: {
    normal: [created, complete],
    broken: [created, '{oops', complete],
    truncated: [created],
    failed: [
      created,
      {
        type: 'response.failed',
        response: {
          ...base,
          status: 'failed',
          error: { code: 'server_error', message: 'provider broke' },
        },
      },
    ],
    length: [
      created,
      {
        ...complete,
        type: 'response.incomplete',
        response: {
          ...complete.response,
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
        },
      },
    ],
  },
}

for (const width of [1, 7, 65536]) {
  for (const [protocol, suite] of Object.entries(cases)) {
    const isChat = protocol === 'chat'
    for (const [name, frames] of Object.entries(suite)) {
      test(
        protocol + ' ' + name + ' in chunks of ' + width + ' bytes',
        async () => {
          const bytes = new TextEncoder().encode(
            frames
              .map(
                (e: string | Record<string, unknown>, i: number) =>
                  (isChat
                    ? ''
                    : 'event: ' + (e as { type?: string }).type + '\n') +
                  'data: ' +
                  (typeof e === 'string'
                    ? e
                    : JSON.stringify(
                        isChat ? e : { ...e, sequence_number: i }
                      )) +
                  '\n\n'
              )
              .join('')
          )
          let calls = 0,
            executed = 0
          const outcomes: LanguageModelEvidence[] = []
          const provider = createOpenAI({
            apiKey: 'fixture',
            baseURL: 'https://fixture.invalid/v1',
            fetch: async (url) => {
              calls++
              assert.ok(
                String(url).endsWith(
                  isChat ? '/chat/completions' : '/responses'
                )
              )
              return new Response(
                new ReadableStream({
                  start(c) {
                    for (let i = 0; i < bytes.length; i += width)
                      c.enqueue(bytes.slice(i, i + width))
                    c.close()
                  },
                }),
                { headers: { 'content-type': 'text/event-stream' } }
              )
            },
          })
          const runner = new VercelAgentRunner({
            test: (id: string) =>
              isChat ? provider.chat(id) : provider.responses(id),
          }).withMetering({
            async authorize() {
              return {
                async settle(e) {
                  outcomes.push(e)
                },
              }
            },
          })
          const call = runner.stream(
            {
              model: 'test/' + model,
              maxSteps: 1,
              toolChoice: 'auto',
              instructions: 'test',
              messages: [
                { role: 'user', id: '1', content: 'hi', createdAt: new Date() },
              ],
              tools: [
                {
                  name: 'lookup',
                  description: 'lookup',
                  inputSchema: {
                    type: 'object',
                    properties: {
                      b: { type: 'number' },
                      c: { type: 'number' },
                    },
                  },
                  execute: async () => ++executed,
                },
              ],
            },
            { send: () => {}, close: () => {} } as never
          )
          const ok = [
            'normal',
            'noUsage',
            'missingDone',
            'tools',
            'length',
          ].includes(name)
          if (ok) {
            const result = await call
            if (isChat && name !== 'tools') assert.equal(result.text, 'café🚒')
            if (name === 'length') assert.equal(result.finishReason, 'length')
          } else await assert.rejects(call)
          assert.equal(executed, name === 'tools' ? 2 : 0)
          assert.equal(calls, 1)
          assert.equal(outcomes.length, 1)
          const evidence = outcomes[0]
          assert.equal(
            evidence.outcome,
            !ok ? 'failed' : name === 'noUsage' ? 'unresolved' : 'completed'
          )
          if (
            [
              'normal',
              'missingDone',
              'tools',
              'length',
              'usageOnly',
              'brokenTool',
            ].includes(name)
          ) {
            assert.equal(evidence.usage?.cacheReadTokens, 60)
            assert.equal(evidence.usage?.reasoningTokens, 4)
          }
        }
      )
    }
  }
}
