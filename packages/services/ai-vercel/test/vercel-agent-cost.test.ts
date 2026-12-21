import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { MockLanguageModelV4 } from 'ai/test'
import { simulateReadableStream } from 'ai'
import {
  VercelAgentRunner,
  readResponseCost,
} from '../src/vercel-agent-runner.js'
import type { AgentRunnerParams } from '@pikku/core/services'

const usage = {
  inputTokens: { total: 9, noCache: 9, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 4, text: 4, reasoning: 0 },
}
const finishReason = { unified: 'stop' as const, raw: 'stop' }

const params = (): AgentRunnerParams => ({
  model: 'proxy/gpt-test',
  instructions: 'be brief',
  messages: [{ id: 'm', role: 'user', content: 'hi', createdAt: new Date() }],
  tools: [],
  maxSteps: 1,
  toolChoice: 'auto',
})

const runnerFor = (model: MockLanguageModelV4) =>
  new VercelAgentRunner({ proxy: { languageModel: () => model } })

const noop = { send: () => {}, close: () => {} } as never

describe('the cost an LLM proxy reports', () => {
  test('is read from the x-litellm-response-cost header of a generate call', async () => {
    const runner = runnerFor(
      new MockLanguageModelV4({
        doGenerate: async () => ({
          content: [{ type: 'text', text: 'hello' }],
          finishReason,
          usage,
          warnings: [],
          response: { headers: { 'x-litellm-response-cost': '0.00123' } },
        }),
      })
    )

    const result = await runner.run(params())

    assert.equal(result.cost, 0.00123)
    assert.deepEqual(result.usage, { inputTokens: 9, outputTokens: 4 })
  })

  test('is read from the header of a streamed call', async () => {
    const runner = runnerFor(
      new MockLanguageModelV4({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 't' },
              { type: 'text-delta', id: 't', delta: 'hello' },
              { type: 'text-end', id: 't' },
              { type: 'finish', finishReason, usage },
            ],
          }) as never,
          response: { headers: { 'x-litellm-response-cost': '0.5' } },
        }),
      })
    )

    const result = await runner.stream(params(), noop)

    assert.equal(result.cost, 0.5)
    assert.equal(result.usage.inputTokens, 9)
  })

  test('is absent when the provider does not report one', async () => {
    const runner = runnerFor(
      new MockLanguageModelV4({
        doGenerate: async () => ({
          content: [{ type: 'text', text: 'hello' }],
          finishReason,
          usage,
          warnings: [],
        }),
      })
    )

    assert.equal('cost' in (await runner.run(params())), false)
  })

  test('ignores a value that is not a non-negative number', () => {
    assert.equal(readResponseCost({ 'X-LiteLLM-Response-Cost': '0.25' }), 0.25)
    assert.equal(
      readResponseCost({ 'x-litellm-response-cost': 'abc' }),
      undefined
    )
    assert.equal(
      readResponseCost({ 'x-litellm-response-cost': '-1' }),
      undefined
    )
    assert.equal(readResponseCost(undefined), undefined)
  })
})

import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type {
  LanguageModelEvidence,
  LanguageModelMeter,
  LanguageModelRequest,
} from '../src/index.js'

const upstreamUsage = {
  prompt_tokens: 100,
  completion_tokens: 12,
  total_tokens: 112,
  prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 10 },
  completion_tokens_details: { reasoning_tokens: 4 },
  cost: 0.000181,
  private: 'do-not-capture',
}

const fixture = () => {
  const calls: {
    url: string
    key: string | null
    model: string
    limit: number
  }[] = []
  const fetch = async (url: RequestInfo | URL, options?: RequestInit) => {
    assert.ok(typeof options?.body === 'string')
    const body = JSON.parse(options.body)
    calls.push({
      url: url instanceof Request ? url.url : url.toString(),
      key: new Headers(options?.headers).get('authorization'),
      model: body.model,
      limit: body.max_tokens ?? body.max_completion_tokens,
    })
    const meta = { id: 'chat-1', model: body.model, created: 123 }
    const headers = { 'x-request-id': 'req-1', 'x-private': 'do-not-capture' }
    if (body.stream) {
      const frames = [
        {
          ...meta,
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: 'secret reply' },
              finish_reason: null,
            },
          ],
        },
        { ...meta, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
        { ...meta, choices: [], usage: upstreamUsage },
      ]
      return new Response(
        frames.map((f) => 'data: ' + JSON.stringify(f) + '\n\n').join('') +
          'data: [DONE]\n\n',
        {
          headers: { ...headers, 'content-type': 'text/event-stream' },
        }
      )
    }
    return Response.json(
      {
        ...meta,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'secret reply' },
            finish_reason: 'stop',
          },
        ],
        usage: upstreamUsage,
      },
      { headers }
    )
  }
  return { calls, fetch }
}

function recorder() {
  const requests: LanguageModelRequest[] = []
  const outcomes: LanguageModelEvidence[] = []
  const meter: LanguageModelMeter = {
    async authorize(request) {
      requests.push(request)
      return {
        maxOutputTokens: 32,
        async settle(evidence) {
          outcomes.push(evidence)
          return { costMicros: 181 }
        },
      }
    },
  }
  return { requests, outcomes, meter }
}

describe('opt-in language model metering', () => {
  for (const kind of ['compatible', 'named']) {
    test(
      kind +
        ' resolves credentials for each Chat request and captures allowlisted evidence once',
      async () => {
        const { fetch, calls } = fixture()
        const { meter, requests, outcomes } = recorder()
        const factory = (apiKey: string) => {
          const baseURL = 'https://fixture.invalid/v1'
          if (kind === 'compatible') {
            const provider = createOpenAICompatible({
              apiKey,
              name: 'studio',
              baseURL,
              fetch,
              includeUsage: true,
            })
            return { proxy: (name: string) => provider.chatModel(name) }
          }
          const provider = createOpenAI({
            apiKey,
            name: 'litellm',
            baseURL,
            fetch,
          })
          return {
            proxy: {
              languageModel: (name: string) => provider.chat(name),
              transcription: (model: string) => provider.transcription(model),
              speech: (model: string) => provider.speech(model),
            },
          }
        }
        const root = new VercelAgentRunner({}, factory)
        const scoped = root.withMetering(meter)
        await assert.rejects(
          scoped.withApiKey('').run(params()),
          /Unknown AI provider/
        )
        const results = await Promise.all([
          scoped.withApiKey('secret-a').run(params()),
          root
            .withApiKey('secret-b')
            .withMetering(meter)
            .stream(params(), noop),
        ])
        assert.equal(calls.length, 2)
        assert.deepEqual(
          calls
            .map((c) => c.key)
            .sort((a, b) => (a ?? '').localeCompare(b ?? '')),
          ['Bearer secret-a', 'Bearer secret-b']
        )
        for (const call of calls) {
          assert.equal(call.url, 'https://fixture.invalid/v1/chat/completions')
          assert.equal(call.model, 'gpt-test')
          assert.equal(call.limit, 32)
        }
        assert.equal(requests.length, 2)
        assert.deepEqual(
          requests.map((r) => r.stream).sort((a, b) => Number(a) - Number(b)),
          [false, true]
        )
        for (const request of requests) {
          assert.equal(request.model, 'proxy/gpt-test')
          assert.equal(request.upstreamModel, 'gpt-test')
        }
        assert.equal(outcomes.length, 2)
        for (const evidence of outcomes) {
          assert.equal(evidence.outcome, 'completed')
          assert.equal(evidence.providerRequestId, 'req-1')
          assert.equal(evidence.reportedCost, '0.000181')
          assert.deepEqual(evidence.usage, {
            inputTokens: 100,
            outputTokens: 12,
            uncachedTokens: 30,
            cacheReadTokens: 60,
            cacheWriteTokens: 10,
            reasoningTokens: 4,
          })
        }
        assert.doesNotMatch(
          JSON.stringify({ requests, outcomes }),
          /secret|do-not-capture|be brief/
        )
        for (const result of results) {
          assert.equal(result.cost, 0.000181)
          assert.equal(result.text, 'secret reply')
        }
        assert.deepEqual(root.providers, {})
      }
    )
  }
  test('denial and unsupported model versions dispatch nothing', async () => {
    let calls = 0
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        calls++
        throw new Error('unexpected')
      },
    })
    const runner = runnerFor(model).withMetering({
      authorize: async () => {
        throw new Error('budget exhausted')
      },
    })
    await assert.rejects(runner.run(params()), /budget exhausted/)
    await assert.rejects(runner.stream(params(), noop), /budget exhausted/)
    await assert.rejects(
      new VercelAgentRunner({
        proxy: () => ({ specificationVersion: 'v3' }),
      })
        .withMetering(recorder().meter)
        .run(params()),
      /v4/i
    )
    assert.equal(calls, 0)
  })
  test('SDK retryable failures dispatch once per authorized attempt', async () => {
    const { meter, outcomes } = recorder()
    let calls = 0
    const provider = createOpenAI({
      apiKey: 'unused',
      baseURL: 'https://fixture.invalid',
      fetch: async () => {
        calls++
        return Response.json(
          { error: { message: 'unavailable', type: 'server_error' } },
          { status: 503 }
        )
      },
    })
    const runner = new VercelAgentRunner({
      proxy: (id: string) => provider.chat(id),
    }).withMetering(meter)
    await assert.rejects(runner.run(params()))
    await assert.rejects(runner.stream(params(), noop))
    assert.equal(calls, 2)
    assert.deepEqual(
      outcomes.map((e) => e.outcome),
      ['failed', 'failed']
    )
    for (const outcome of outcomes) assert.equal(outcome.usage, undefined)
  })
  test('a settlement failure is surfaced without settling or dispatching again', async () => {
    let writes = 0
    const { fetch, calls } = fixture()
    const runner = new VercelAgentRunner({
      proxy: (name: string) =>
        createOpenAI({ apiKey: 'fixture', fetch }).chat(name),
    }).withMetering({
      async authorize() {
        return {
          async settle() {
            writes++
            throw new Error('commit failed')
          },
        }
      },
    })
    await assert.rejects(runner.run(params()), /commit failed/)
    await assert.rejects(runner.stream(params(), noop), /commit failed/)
    assert.equal(calls.length, 2)
    assert.equal(writes, 2)
  })
})

describe('metering lifecycle and integrity', () => {
  test('abort during dispatch fencing records a proven non-dispatch', async () => {
    const abort = new AbortController()
    const { fetch, calls } = fixture()
    const outcomes: LanguageModelEvidence[] = []
    const runner = new VercelAgentRunner({
      proxy: (name: string) =>
        createOpenAI({ apiKey: 'fixture', fetch }).chat(name),
    }).withMetering({
      async authorize() {
        return {
          async beforeDispatch() {
            abort.abort()
          },
          async settle(e) {
            outcomes.push(e)
          },
        }
      },
    })
    await assert.rejects(runner.run({ ...params(), abortSignal: abort.signal }))
    assert.equal(calls.length, 0)
    assert.deepEqual(outcomes, [{ outcome: 'cancelled', dispatched: false }])
  })
  test('a broken transport is not a consumer cancellation', async () => {
    const { meter, outcomes } = recorder()
    const runner = runnerFor(
      new MockLanguageModelV4({
        doStream: async () => ({
          stream: new ReadableStream({
            pull() {
              throw new Error('truncated')
            },
          }),
        }),
      })
    ).withMetering(meter)
    await assert.rejects(runner.stream(params(), noop))
    assert.deepEqual(outcomes, [{ outcome: 'failed', dispatched: true }])
  })
  for (const [label, raw] of Object.entries({
    'cost without totals': { cost: 0 },
    'null counts': { prompt_tokens: null, completion_tokens: 0 },
    'mixed currency': {
      prompt_tokens: 0,
      completion_tokens: 0,
      cost: 'EUR 0.02',
    },
  })) {
    test('does not trust ' + label, async () => {
      const { meter, outcomes } = recorder()
      const runner = runnerFor(
        new MockLanguageModelV4({
          doGenerate: async () => ({
            content: [{ type: 'text', text: 'hello' }],
            finishReason,
            warnings: [],
            response: { body: { usage: raw } },
            usage: {
              inputTokens: {
                total: 0,
                noCache: 0,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 0, text: 0, reasoning: 0 },
            },
          }),
        })
      ).withMetering(meter)
      await runner.run(params())
      assert.equal(outcomes[0]?.outcome, 'unresolved')
    })
  }
  test('conflicting reported amounts cannot be overwritten by a later frame', async () => {
    const { meter, outcomes } = recorder()
    const runner = runnerFor(
      new MockLanguageModelV4({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'raw',
                rawValue: {
                  usage: { prompt_tokens: 9, completion_tokens: 4, cost: 0.1 },
                },
              },
              {
                type: 'raw',
                rawValue: {
                  usage: { prompt_tokens: 9, completion_tokens: 4, cost: 0.2 },
                },
              },
              { type: 'finish', finishReason, usage },
            ],
          }) as never,
        }),
      })
    ).withMetering(meter)
    await runner.stream(params(), noop)
    assert.equal(outcomes[0]?.outcome, 'unresolved')
    assert.equal(outcomes[0]?.reportedCost, undefined)
    assert.equal(outcomes[0]?.error, 'conflicting_usage')
  })
})

test('metered compatible requests cannot override an approved model, output limit or attribution', async () => {
  const { fetch, calls } = fixture()
  const provider = createOpenAICompatible({
    name: 'studio',
    apiKey: 'fixture',
    baseURL: 'https://fixture.invalid',
    fetch,
  })
  const { meter, requests } = recorder()
  const runner = new VercelAgentRunner({
    proxy: (name: string) => provider.chatModel(name),
  }).withMetering(meter)
  for (const override of [
    { model: 'expensive' },
    { max_tokens: 1234 },
    { metadata: { tenant: 'attacker' } },
    { n: 3 },
  ]) {
    await assert.rejects(
      runner.run({ ...params(), providerOptions: { studio: override } }),
      /provider option/i
    )
  }
  assert.equal(calls.length, 0)
  assert.equal(requests.length, 0)
})

test('abort before SDK dispatch never invokes a provider even when the signal trips during authorization', async () => {
  const { fetch, calls } = fixture()
  const controller = new AbortController()
  const outcomes: LanguageModelEvidence[] = []
  const runner = new VercelAgentRunner({
    proxy: (name: string) =>
      createOpenAI({ apiKey: 'fixture', fetch }).chat(name),
  }).withMetering({
    async authorize() {
      controller.abort()
      return {
        async settle(e) {
          outcomes.push(e)
        },
      }
    },
  })
  await assert.rejects(
    runner.stream({ ...params(), abortSignal: controller.signal }, noop)
  )
  assert.equal(calls.length, 0)
  assert.deepEqual(outcomes, [{ outcome: 'cancelled', dispatched: false }])
})

describe('metered dispatch bounds', () => {
  for (const stream of [false, true]) {
    test(
      'a trusted input bound runs after prompt assembly on ' +
        (stream ? 'stream' : 'generate'),
      async () => {
        const { fetch, calls } = fixture()
        const receipts: LanguageModelEvidence[] = []
        let measured = false
        const runner = new VercelAgentRunner({
          proxy: (name: string) =>
            createOpenAI({ apiKey: 'fixture', fetch }).chat(name),
        }).withMetering({
          authorize: async () => ({
            measureInput: (input) => {
              assert.ok(input.prompt.some((message) => message.role === 'user'))
              measured = true
              return 500
            },
            beforeDispatch: async (bound) => {
              assert.equal(bound, 500)
              throw new Error('prompt outside reservation')
            },
            settle: async (ev) => {
              receipts.push(ev)
            },
          }),
        })
        await assert.rejects(
          stream ? runner.stream(params(), noop) : runner.run(params()),
          /prompt outside reservation/
        )
        assert.equal(measured, true)
        assert.equal(calls.length, 0)
        assert.deepEqual(receipts, [{ dispatched: false, outcome: 'failed' }])
      }
    )
    test(
      'the provider receives the deadline and a late success cannot run tools on ' +
        (stream ? 'stream' : 'generate'),
      async () => {
        const receipts: LanguageModelEvidence[] = []
        let sent = 0
        let timedOut = false
        const provider = createOpenAI({
          apiKey: 'fixture',
          baseURL: 'https://fixture.invalid',
          fetch: async (_url, init) => {
            sent++
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 300)
              init?.signal?.addEventListener(
                'abort',
                () => {
                  timedOut = true
                  clearTimeout(timer)
                  resolve()
                },
                { once: true }
              )
            })
            throw new Error('provider stopped')
          },
        })
        const runner = new VercelAgentRunner({
          proxy: (name: string) => provider.chat(name),
        }).withMetering({
          authorize: async () => ({
            timeoutMs: 50,
            settle: async (ev) => {
              receipts.push(ev)
            },
          }),
        })
        await assert.rejects(
          stream ? runner.stream(params(), noop) : runner.run(params())
        )
        assert.equal(timedOut, true)
        assert.equal(sent, 1)
        assert.equal(receipts.length, 1)
        assert.equal(receipts[0]?.dispatched, true)
        assert.equal(receipts[0]?.outcome, 'cancelled')
      }
    )
  }
})
