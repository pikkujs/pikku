import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { z } from 'zod'
import { AIProviderNotConfiguredError } from '../../src/errors/index.js'
import { resetPikkuState } from '../../src/pikku-state.js'
import { sealConnector } from '../../src/sealed/index.js'
import {
  SEALED_AGENT_RUNNER_ORIGIN,
  sealAgents,
} from '../../src/wirings/agent/sealed-agents.js'

const real = globalThis.fetch
beforeEach(() => resetPikkuState())
afterEach(() => {
  globalThis.fetch = real
  resetPikkuState()
})

const Title = z.object({ title: z.string(), note: z.string().optional() })
const input = { message: 'A red door', threadId: 't', resourceId: 'r' }

const host = (func: (wire: any, data: any) => unknown, more: object = {}) => {
  const module = sealConnector({
    context: new AsyncLocalStorage<object>(),
    actions: { ask: { func: (_services, data, wire) => func(wire, data) } },
    agents: sealAgents({
      agents: {
        writer: {
          agent: {
            name: 'writer',
            description: 'Writes titles',
            role: 'You name pictures.',
            goal: 'One short title.',
            model: 'quick',
            temperature: 0.2,
            // Its host has checked who asks, so none of these get in the way.
            scopes: ['nobody:has'],
            ...more,
          },
          ...('output' in more && {
            outputSchema: z.toJSONSchema(Title),
          }),
        },
      },
      models: {
        quick: {
          name: 'Quick',
          description: 'Short answers',
          capabilities: ['json_schema'],
        },
      },
    }),
  })
  const post = async (path: string, body: object) => {
    const response = await module.fetch(
      new Request(`http://sealed${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    )
    return response.json() as Promise<any>
  }
  return {
    call: (id = 'one', data: object = {}) =>
      post('/call', { id, action: 'ask', input: data, settings: {} }),
    answer: (want: { id: string }, status: number, body?: object, id = 'one') =>
      post('/answers', {
        id,
        answers: [
          {
            id: want.id,
            status,
            body: Buffer.from(JSON.stringify(body ?? {})).toString('base64'),
          },
        ],
      }),
  }
}
const step = (more: object) => ({
  text: '',
  toolCalls: [],
  toolResults: [],
  usage: { inputTokens: 3, outputTokens: 2 },
  finishReason: 'stop',
  ...more,
})
const asked = (want: { body: string }) =>
  JSON.parse(Buffer.from(want.body, 'base64').toString())

describe('sealAgents', () => {
  test('an agent is one request to the host, which knows only the name of the model', async () => {
    const { call, answer } = host(({ rpc }) => rpc.agent.run('writer', input))
    const { wants } = await call()
    assert.equal(wants.length, 1)
    assert.deepEqual(
      [wants[0].method, wants[0].url],
      ['POST', `${SEALED_AGENT_RUNNER_ORIGIN}/run`]
    )
    const request = asked(wants[0])
    assert.equal(request.model, 'quick')
    assert.equal(request.temperature, 0.2)
    assert.equal(request.agentId, 'writer')
    assert.equal(request.instructions, 'You name pictures.\n\nOne short title.')
    assert.equal(request.messages.length, 1)
    assert.equal(request.messages[0].content, 'A red door')
    const { done } = await answer(wants[0], 200, step({ text: 'Red door' }))
    assert.equal(done.result, 'Red door')
    assert.deepEqual(done.usage, { inputTokens: 3, outputTokens: 2 })
  })

  test('an answer with a schema is checked against it', async () => {
    const { call, answer } = host(
      async ({ rpc }) => (await rpc.agent.run('writer', input)).result,
      { output: Title }
    )
    const first = await call()
    assert.deepEqual(asked(first.wants[0]).outputSchema.required, ['title'])
    assert.deepEqual(
      await answer(
        first.wants[0],
        200,
        step({ object: { title: 'Red', note: null } })
      ),
      { done: { title: 'Red' } }
    )
    for (const [id, wrong] of [
      ['two', { object: { title: 7 } }],
      ['three', { text: 'no object at all' }],
    ] as const) {
      const { wants } = await call(id)
      assert.deepEqual(await answer(wants[0], 200, step(wrong), id), {
        failed: 'other',
      })
    }
  })

  test('an addon can go on when its host has no AI', async () => {
    const { call, answer } = host(({ rpc }) =>
      rpc.agent
        .run('writer', input)
        .catch((error: Error) => error instanceof AIProviderNotConfiguredError)
    )
    const none = await call()
    assert.deepEqual(await answer(none.wants[0], 503), { done: true })
    const refused = await call('two')
    assert.deepEqual(await answer(refused.wants[0], 403, {}, 'two'), {
      done: false,
    })
  })

  test('calls side by side get their own answers', async () => {
    const { call, answer } = host(
      async ({ rpc }, { message }) =>
        (await rpc.agent.run('writer', { ...input, message })).result
    )
    const [a, b] = await Promise.all([
      call('a', { message: 'A' }),
      call('b', { message: 'B' }),
    ])
    assert.equal(asked(a.wants[0]).messages[0].content, 'A')
    assert.equal(asked(b.wants[0]).messages[0].content, 'B')
    assert.deepEqual(
      await Promise.all([
        answer(b.wants[0], 200, step({ text: 'for B' }), 'b'),
        answer(a.wants[0], 200, step({ text: 'for A' }), 'a'),
      ]),
      [{ done: 'for B' }, { done: 'for A' }]
    )
  })

  test('an agent it does not have, or a model of its own choosing, is refused', async () => {
    const { call } = host(({ rpc }, { name, model }) =>
      rpc.agent.run(name, { ...input, model })
    )
    assert.deepEqual(await call('one', { name: 'other' }), { failed: 'other' })
    assert.deepEqual(
      await call('two', { name: 'writer', model: 'openai/gpt-5' }),
      { failed: 'other' }
    )
  })
})
