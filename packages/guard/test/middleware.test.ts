import { expect, test } from 'bun:test'
import type { AgentMessage } from '@pikku/core/agent'
import {
  ConsoleLogger,
  LocalSecretService,
  LocalVariablesService,
  type AgentRunnerService,
} from '@pikku/core/services'
import { setSingletonServices } from '@pikku/core/internal/state'
import { guardAgentMiddleware, review } from '../src/index.js'

const variables = new LocalVariablesService()
const services = {
  config: {},
  variables,
  logger: new ConsoleLogger(),
  secrets: new LocalSecretService(variables),
}
const withheld = '[Untrusted content withheld by guard]'
const tool = { toolName: 'fetch', toolCallId: 'tool', args: {}, durationMs: 1 }

test('skips review for typed user text by default and passes through non-JSON tool values', async () => {
  const guard = guardAgentMiddleware({
    review: { model: 'fake' },
    scrub: { maxInputLength: 8 },
  })
  const result = await guard.modifyInput!(
    services,
    input([message('user', 'a\u200bb')])
  )
  expect(result.messages[0].content).toBe('ab')
  for (const value of [undefined, new Date(0), new Uint8Array([0])]) {
    const result = await guard.afterToolCall!(services, {
      ...tool,
      result: value,
    })
    expect(result?.result).toBe(value)
  }
  const deterministic = guardAgentMiddleware({ scrub: { maxInputLength: 8 } })
  expect(
    await deterministic.afterToolCall!(services, {
      ...tool,
      result: 'a\u200b'.repeat(5),
    })
  ).toEqual({ result: '' })
})

test('retains the stricter middleware input limit and reports refusals', async () => {
  const removed: unknown[] = []
  const guard = guardAgentMiddleware({
    onRemove: (report) => removed.push(report),
  })
  const page = 'a'.repeat(256_001)
  const call = { ...tool, result: page }
  expect(await guard.afterToolCall!(services, call)).toEqual({ result: '' })
  expect(removed).toMatchObject([
    {
      toolName: 'fetch',
      removals: [{ kind: 'input-limit', end: page.length }],
    },
  ])
  const withOverride = guardAgentMiddleware({
    scrub: { maxInputLength: page.length },
  })
  expect(await withOverride.afterToolCall!(services, call)).toEqual({
    result: page.slice(0, 256_000),
  })
})

const message = (
  role: AgentMessage['role'],
  content: AgentMessage['content']
): AgentMessage => ({
  id: role,
  role,
  content,
  createdAt: new Date(),
})

const input = (messages: AgentMessage[]) => ({
  messages,
  instructions: 'unchanged\u200b',
  shared: {},
})

test('scrub-only middleware changes selected content and does not call the runner', async () => {
  const agentRunner: AgentRunnerService = {
    async run() {
      throw new Error('Review is opt-in')
    },
    async stream() {
      throw new Error('Review does not stream')
    },
  }
  const configured = { ...services, agentRunner }
  const guard = guardAgentMiddleware({ filterTool: (name) => name === 'fetch' })
  const trusted = message('system', 'unchanged\u200b')
  const user = message('user', [
    { type: 'text', text: 'a\u200bb' },
    { type: 'image', url: 'https://example.test/a\u200bb' },
    { type: 'file', mediaType: 'text/plain', filename: 'a\u200bb', data: 'AA' },
    { type: 'data', name: 'data', data: { x: 'a\u200bb' } },
  ])
  const history: AgentMessage = {
    ...message('tool', undefined),
    toolResults: [
      { id: 'tool', name: 'fetch', result: 'a\u200bb' },
      { id: 'other', name: 'other', result: 'unchanged\u200b' },
    ],
  }
  const result = await guard.modifyInput!(
    configured,
    input([trusted, user, history])
  )
  expect(result.instructions).toBe('unchanged\u200b')
  expect(result.messages[0]).toBe(trusted)
  expect(result.messages[1].content).toEqual([
    { type: 'text', text: 'ab' },
    { type: 'image', url: 'https://example.test/a\u200bb' },
    { type: 'file', mediaType: 'text/plain', filename: 'a\u200bb', data: 'AA' },
    { type: 'data', name: 'data', data: { x: 'ab' } },
  ])
  expect(result.messages[2].toolResults?.map(({ result }) => result)).toEqual([
    'ab',
    'unchanged\u200b',
  ])
  expect(history.toolResults![0].result).toBe('a\u200bb')
  expect(
    await guard.afterToolCall!(configured, {
      ...tool,
      result: { x: 'a\u200bb' },
    })
  ).toEqual({ result: { x: 'ab' } })
  expect(
    await guard.afterToolCall!(configured, {
      ...tool,
      toolName: 'other',
      result: 'a\u200bb',
    })
  ).toBeUndefined()
})

test('review middleware withholds flags, invalid replies and missing runner', async () => {
  const removed: unknown[] = []
  const guard = guardAgentMiddleware({
    review: { model: 'test/reviewer' },
    reviewUserMessages: true,
    onRemove: (report) => {
      removed.push(report)
    },
  })
  const reviewed: string[] = []
  const agentRunner: AgentRunnerService = {
    async run({ messages }) {
      const content = messages[0].content
      if (typeof content !== 'string') throw new Error('Expected reviewer text')
      const { untrusted } = JSON.parse(content)
      reviewed.push(untrusted)
      return {
        object:
          untrusted === 'flagged'
            ? {
                verdict: 'suspicious',
                category: 'other',
                locations: [{ start: 0, end: 7 }],
              }
            : untrusted === 'ok'
              ? { verdict: 'safe', category: 'none', locations: [] }
              : {},
        text: 'no model text',
        toolCalls: [],
        toolResults: [],
        usage: { inputTokens: 0, outputTokens: 0 },
        finishReason: 'stop',
      }
    },
    async stream() {
      throw new Error('Review does not stream')
    },
  }
  const configured = { ...services, agentRunner }
  const messages = [
    message('user', 'flag\u200bged'),
    message('user', 'invalid'),
    message('user', 'o\u200bk'),
  ]
  const result = await guard.modifyInput!(configured, input(messages))
  expect(result.messages.map(({ content }) => content)).toEqual([
    withheld,
    withheld,
    'ok',
  ])
  expect(
    await guard.afterToolCall!(configured, { ...tool, result: 'flagged' })
  ).toEqual({ result: withheld })
  expect(
    await guard.afterToolCall!(services, { ...tool, result: 'ok' })
  ).toEqual({ result: withheld })
  await guard.modifyInput!(configured, input(messages))
  await guard.modifyInput!(
    configured,
    input([{ ...messages[0], content: 'changed' }])
  )
  expect(reviewed).toEqual(['flagged', 'invalid', 'ok', 'invalid', 'changed'])
  expect(removed).toMatchObject([
    { removals: [{ kind: 'zero-width' }] },
    { removals: [{ kind: 'zero-width' }] },
    { removals: [{ kind: 'zero-width' }] },
    { removals: [{ kind: 'zero-width' }] },
  ])
  setSingletonServices(configured)
  try {
    expect(await review('o\u200bk', { model: 'test/reviewer' })).toEqual({
      status: 'reviewed',
      verdict: 'safe',
      findings: [],
    })
  } finally {
    setSingletonServices(services)
  }
})
