import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { VercelAgentRunner } from '../src/vercel-agent-runner.js'

describe('VercelAgentRunner.withApiKey', () => {
  test('returns same instance when no providerFactory is set', () => {
    const providers = { openai: {} }
    const runner = new VercelAgentRunner(providers)
    const result = runner.withApiKey('my-key')
    assert.strictEqual(result, runner)
  })

  test('returns new runner with factory-derived providers when providerFactory is set', () => {
    const baseProviders = { openai: { base: true } }
    const factory = (apiKey: string) => ({ openai: { apiKey } })
    const runner = new VercelAgentRunner(baseProviders, factory)

    const scoped = runner.withApiKey('secret-123')

    assert.notStrictEqual(scoped, runner)
    assert.ok(scoped instanceof VercelAgentRunner)
    assert.deepEqual(scoped.providers, { openai: { apiKey: 'secret-123' } })
    assert.deepEqual(runner.providers, baseProviders)
  })

  test('each withApiKey call produces an independent runner', () => {
    const factory = (apiKey: string) => ({ openai: { apiKey } })
    const runner = new VercelAgentRunner({}, factory)

    const first = runner.withApiKey('key-a')
    const second = runner.withApiKey('key-b')

    assert.notStrictEqual(first, second)
    assert.deepEqual(first.providers, { openai: { apiKey: 'key-a' } })
    assert.deepEqual(second.providers, { openai: { apiKey: 'key-b' } })
  })
})

describe('VercelAgentRunner provider resolution', () => {
  /** `getProvider` is private, and the rule it encodes is the unit under test
   *  — going through `run`/`transcribe` would drag a real AI SDK call in. */
  const resolve = (providers: Record<string, unknown>, name: string) =>
    (new VercelAgentRunner(providers) as any).getProvider(name)

  test('an exact entry wins over the catch-all', () => {
    const direct = { name: 'direct' }
    const gateway = { name: 'gateway' }

    // The shape that makes "everything through the gateway except this one"
    // expressible — which is the whole point of the precedence.
    assert.strictEqual(
      resolve({ deepinfra: direct, '*': gateway }, 'deepinfra'),
      direct
    )
    assert.strictEqual(
      resolve({ deepinfra: direct, '*': gateway }, 'anthropic'),
      gateway
    )
  })

  test('the catch-all resolves names nobody registered', () => {
    const scripted = { name: 'scripted' }
    const providers = { '*': scripted }

    // A scripted suite must stay sealed against model strings written after
    // it: no name may fall through to a real endpoint.
    assert.strictEqual(resolve(providers, 'openai'), scripted)
    assert.strictEqual(resolve(providers, 'deepinfra'), scripted)
    assert.strictEqual(resolve(providers, 'invented-yesterday'), scripted)
  })

  test('without a catch-all an unknown provider still throws, naming what exists', () => {
    assert.throws(
      () => resolve({ openai: {} }, 'deepinfra'),
      /Unknown AI provider: 'deepinfra'\. Available: openai/
    )
  })

  test('an empty record throws rather than resolving to undefined', () => {
    assert.throws(() => resolve({}, 'openai'), /Available: none/)
  })
})

describe('VercelAgentRunner.transcribe on silence', () => {
  /** A provider whose model transcribes everything to nothing. */
  const silentProvider = (text: string) => ({
    transcription: (modelId: string) => ({
      specificationVersion: 'v3' as const,
      provider: 'stub',
      modelId,
      async doGenerate() {
        return {
          text,
          segments: [],
          warnings: [],
          response: { timestamp: new Date(0), modelId, headers: {} },
        }
      },
    }),
  })

  const runner = (text: string) =>
    new VercelAgentRunner({ stub: silentProvider(text) })

  test('a turn with no speech returns empty text rather than throwing', async () => {
    // The AI SDK treats an empty transcript as an error, which is right for a
    // transcription job and wrong at a microphone: a pause is the most ordinary
    // thing a silence detector can hand us, and it must not fail the run.
    const result = await runner('').transcribe({
      model: 'stub/whisper',
      audio: new Uint8Array([1, 2, 3]),
    })

    assert.equal(result.text, '')
    assert.deepEqual(result.segments, [])
  })

  test('a real transcript still comes through untouched', async () => {
    const result = await runner('the transcribed spoken words').transcribe({
      model: 'stub/whisper',
      audio: new Uint8Array([1, 2, 3]),
    })

    assert.equal(result.text, 'the transcribed spoken words')
  })
})

import { MockLanguageModelV4 } from 'ai/test'
import { simulateReadableStream } from 'ai'
import type { LanguageModelEvidence } from '../src/index.js'
import type { AgentRunnerParams } from '@pikku/core/services'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'

describe('metered terminal evidence', () => {
  const params: AgentRunnerParams = {
    model: 'proxy/gpt-test',
    instructions: 'hello',
    maxSteps: 1,
    tools: [],
    toolChoice: 'auto',
    messages: [{ role: 'user', id: '1', content: 'hi', createdAt: new Date() }],
  }
  const noop = { send: () => {}, close: () => {} } as never
  const finish: LanguageModelV4StreamPart = {
    type: 'finish',
    finishReason: { unified: 'stop', raw: 'stop' },
    usage: {
      inputTokens: { total: 9, noCache: 9, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
  }
  function observe(
    source:
      LanguageModelV4StreamPart[] | ReadableStream<LanguageModelV4StreamPart>
  ) {
    const evidence: LanguageModelEvidence[] = []
    const runner = new VercelAgentRunner({
      proxy: () =>
        new MockLanguageModelV4({
          doStream: async () => ({
            stream: Array.isArray(source)
              ? simulateReadableStream({ chunks: source })
              : source,
          }),
        }),
    }).withMetering({
      async authorize() {
        return {
          async settle(e) {
            evidence.push(e)
          },
        }
      },
    })
    return { runner, evidence }
  }

  for (const [label, parts] of Object.entries({
    'error followed by stop': [
      { type: 'error', error: new Error('failure') },
      finish,
    ],
    'ambiguous finish': [
      { ...finish, finishReason: { unified: 'other', raw: 'surprise' } },
    ],
    'two terminal frames': [finish, finish],
    'incomplete tool JSON': [
      { type: 'tool-call', toolName: 'load', toolCallId: 'a', input: '{"id":' },
      { ...finish, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } },
    ],
    'wrong argument type': [
      {
        type: 'tool-call',
        toolName: 'load',
        toolCallId: 'a',
        input: '{"id":1}',
      },
      { ...finish, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } },
    ],
  })) {
    test('rejects ' + label + ' while retaining billable usage', async () => {
      let executions = 0
      const { runner, evidence } = observe(parts as LanguageModelV4StreamPart[])
      await assert.rejects(
        runner.stream(
          {
            ...params,
            tools: [
              {
                name: 'load',
                description: 'load',
                inputSchema: {
                  type: 'object',
                  properties: { id: { type: 'string' } },
                  required: ['id'],
                },
                execute: async () => ++executions,
              },
            ],
          },
          noop
        )
      )
      assert.equal(executions, 0)
      assert.equal(evidence.length, 1)
      assert.equal(evidence[0].outcome, 'failed')
      assert.equal(evidence[0].usage?.outputTokens, 1)
    })
  }
  test('missing usage cannot become a zero-cost success', async () => {
    const { runner, evidence } = observe([
      { ...finish, usage: { ...finish.usage, raw: { prompt_tokens: 9 } } },
    ])
    await runner.stream(params, noop)
    assert.equal(evidence.length, 1)
    assert.equal(evidence[0].outcome, 'unresolved')
    assert.equal(evidence[0].usage, undefined)
  })
  test('cancels the upstream when a consumer abandons a stream without waiting for EOF', async () => {
    let cancelled = false
    const { runner, evidence } = observe(
      new ReadableStream({
        start(c) {
          c.enqueue({ type: 'text-start', id: 't' })
          c.enqueue({ type: 'text-delta', id: 't', delta: 'hi' })
        },
        cancel() {
          cancelled = true
        },
      })
    )
    await assert.rejects(
      runner.stream(params, {
        send: async () => {
          throw new Error('left')
        },
        close: () => {},
      } as never),
      /left/
    )
    assert.equal(cancelled, true)
    assert.deepEqual(
      evidence.map((e) => e.outcome),
      ['cancelled']
    )
  })
  test('settles once when the caller interrupts a pending read', async () => {
    const abort = new AbortController()
    const { runner, evidence } = observe(
      new ReadableStream({
        start(c) {
          c.enqueue({ type: 'text-start', id: 't' })
          c.enqueue({ type: 'text-delta', id: 't', delta: 'hi' })
        },
      })
    )
    await assert.rejects(
      runner.stream({ ...params, abortSignal: abort.signal }, {
        send: () => abort.abort(),
        close: () => {},
      } as never)
    )
    assert.deepEqual(
      evidence.map((e) => e.outcome),
      ['cancelled']
    )
  })
})
