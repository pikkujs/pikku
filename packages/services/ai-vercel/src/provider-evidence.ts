import type {
  LanguageModelV4Usage,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider'
import type { LanguageModelUsage } from './language-model-meter.js'

export const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

export const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const usageFields = [
  'prompt_tokens',
  'completion_tokens',
  'input_tokens',
  'output_tokens',
  'total_tokens',
  'cache_creation_input_tokens',
  'cache_read_input_tokens',
] as const
const detailFields = {
  prompt_tokens_details: ['cached_tokens', 'cache_write_tokens'],
  completion_tokens_details: ['reasoning_tokens'],
  input_tokens_details: ['cached_tokens', 'cache_write_tokens'],
  output_tokens_details: ['reasoning_tokens'],
  cache_creation: ['ephemeral_5m_input_tokens', 'ephemeral_1h_input_tokens'],
}

/** Preserve presence and invalid values, without retaining unrecognized upstream fields. */
export function projectUsage(input: Record<string, unknown>) {
  const result: Record<string, number | null> = {}
  const read = (
    object: Record<string, unknown>,
    field: string,
    key: string
  ) => {
    if (Object.hasOwn(object, field))
      result[key] = count(object[field]) ? object[field] : null
  }
  for (const field of usageFields) read(input, field, field)
  for (const [name, fields] of Object.entries(detailFields)) {
    const nested = record(input[name])
    if (!nested) {
      if (input[name] != null) result[name] = null
      continue
    }
    for (const field of fields) read(nested, field, name + '.' + field)
  }
  return result
}
export type OriginalUsage = ReturnType<typeof projectUsage>

/** SDK zero defaults are not evidence of a zero-valued upstream counter. */
export function counters(
  usage: LanguageModelV4Usage,
  original?: OriginalUsage
): LanguageModelUsage | undefined {
  const raw = original ?? (usage.raw ? projectUsage(usage.raw) : undefined)
  const input = usage.inputTokens
  const output = usage.outputTokens
  if (
    !count(input.total) ||
    !count(output.total) ||
    !Number.isSafeInteger(input.total + output.total)
  )
    return
  const result: LanguageModelUsage = {
    inputTokens: input.total,
    outputTokens: output.total,
  }
  if (raw) {
    if (Object.values(raw).some((v) => v === null)) return
    if (
      raw.total_tokens !== undefined &&
      raw.total_tokens !== input.total + output.total
    )
      return
    const chat = 'prompt_tokens' in raw
    const responses = 'input_tokens' in raw
    if (chat === responses) return
    const disjoint =
      'cache_creation_input_tokens' in raw || 'cache_read_input_tokens' in raw
    if (disjoint && chat) return
    if (chat) {
      if (
        raw.prompt_tokens !== input.total ||
        raw.completion_tokens !== output.total
      )
        return
    } else if (
      raw.input_tokens !== (disjoint ? input.noCache : input.total) ||
      raw.output_tokens !== output.total
    )
      return
    const reads = disjoint
      ? raw.cache_read_input_tokens
      : raw[
          chat
            ? 'prompt_tokens_details.cached_tokens'
            : 'input_tokens_details.cached_tokens'
        ]
    const writes = disjoint
      ? raw.cache_creation_input_tokens
      : raw[
          chat
            ? 'prompt_tokens_details.cache_write_tokens'
            : 'input_tokens_details.cache_write_tokens'
        ]
    const reasoning =
      raw[
        chat
          ? 'completion_tokens_details.reasoning_tokens'
          : 'output_tokens_details.reasoning_tokens'
      ]
    for (const [key, value, normalized] of [
      ['cacheReadTokens', reads, input.cacheRead],
      ['cacheWriteTokens', writes, input.cacheWrite],
      ['reasoningTokens', reasoning, output.reasoning],
      [
        'cacheWrite5mTokens',
        raw['cache_creation.ephemeral_5m_input_tokens'],
        undefined,
      ],
      [
        'cacheWrite1hTokens',
        raw['cache_creation.ephemeral_1h_input_tokens'],
        undefined,
      ],
    ] as const) {
      if (value === undefined) {
        if (normalized !== undefined && normalized !== 0) return
        continue
      }
      if (!count(value) || (normalized !== undefined && value !== normalized))
        return
      result[key] = value
    }
    if (disjoint && count(raw.input_tokens))
      result.uncachedTokens = raw.input_tokens
    if (count(reads) && count(writes)) {
      const ordinary = input.total - reads - writes
      if (
        !count(ordinary) ||
        (input.noCache !== undefined && ordinary !== input.noCache)
      )
        return
      result.uncachedTokens = ordinary
    }
  } else {
    // Native V4 providers can supply explicit counters with no OpenAI response body.
    for (const [key, value] of [
      ['uncachedTokens', input.noCache],
      ['cacheReadTokens', input.cacheRead],
      ['cacheWriteTokens', input.cacheWrite],
      ['reasoningTokens', output.reasoning],
    ] as const) {
      if (value === undefined) continue
      if (!count(value)) return
      result[key] = value
    }
  }
  if (
    (result.reasoningTokens ?? 0) > output.total ||
    (result.cacheReadTokens ?? 0) + (result.cacheWriteTokens ?? 0) > input.total
  )
    return
  return result
}

export type ToolCall = Extract<LanguageModelV4StreamPart, { type: 'tool-call' }>

/**
 * Some Chat adapters coalesce multiple finish reasons and can emit a complete
 * tool call before a trailing fragment arrives. Check the original frame order
 * and the final argument strings before authorizing any execution.
 */
export function terminalGuard() {
  let chat = false
  let response = false
  let terminal: string | undefined
  const fragments = new Map<
    number,
    { id?: string; name?: string; args: string }
  >()
  let bytes = 0
  function observe(frame: Record<string, unknown>) {
    if (frame.error != null || frame.type === 'error') return false
    if (Array.isArray(frame.choices)) {
      chat = true
      if (response) return false
      if (!frame.choices.length) return !!record(frame.usage)
      if (terminal || frame.choices.length !== 1) return false
      const choice = record(frame.choices[0])
      if (!choice || (choice.index !== undefined && choice.index !== 0))
        return false
      const delta = record(choice.delta) ?? record(choice.message)
      const calls = delta?.tool_calls
      if (calls != null) {
        if (!Array.isArray(calls)) return false
        for (const [position, item] of calls.entries()) {
          const part = record(item)
          const index = part?.index ?? position
          const f = record(part?.function)
          if (!part || !count(index) || index >= 128 || !f) return false
          const tool = fragments.get(index) ?? { args: '' }
          if (part.id != null) {
            if (
              typeof part.id !== 'string' ||
              (tool.id !== undefined && part.id !== tool.id)
            )
              return false
            tool.id = part.id
          }
          if (f.name != null) {
            if (
              typeof f.name !== 'string' ||
              (tool.name !== undefined && f.name !== tool.name)
            )
              return false
            tool.name = f.name
          }
          if (f.arguments != null) {
            if (typeof f.arguments !== 'string') return false
            bytes += f.arguments.length
            if (bytes > 1048576) return false
            tool.args += f.arguments
          }
          fragments.set(index, tool)
        }
      }
      const reason = choice.finish_reason
      if (reason != null) {
        if (reason !== 'stop' && reason !== 'length' && reason !== 'tool_calls')
          return false
        terminal = reason
      }
    } else if (
      typeof frame.type === 'string' &&
      frame.type.startsWith('response.')
    ) {
      if (terminal || chat) return false
      response = true
      const status = record(frame.response)?.status
      if (frame.type === 'response.completed' && status === 'completed')
        terminal = 'completed'
      if (frame.type === 'response.incomplete' && status === 'incomplete')
        terminal = 'length'
      if (
        frame.type === 'response.failed' ||
        frame.type === 'response.cancelled'
      )
        return false
    }
    return true
  }
  function valid(reason: string, calls: ToolCall[]) {
    if ((reason === 'tool-calls') !== calls.length > 0) return false
    if (response)
      return terminal === (reason === 'length' ? 'length' : 'completed')
    if (!chat) return true
    if (
      terminal !== (reason === 'tool-calls' ? 'tool_calls' : reason) ||
      calls.length !== fragments.size
    )
      return false
    const seen = new Set<string>()
    for (const { id, name, args } of fragments.values()) {
      if (!id || seen.has(id)) return false
      seen.add(id)
      const call = calls.find((item) => item.toolCallId === id)
      if (!call || call.toolName !== name) return false
      try {
        if (
          JSON.stringify(JSON.parse(args)) !==
          JSON.stringify(JSON.parse(call.input))
        )
          return false
      } catch {
        return false
      }
    }
    fragments.clear()
    return true
  }
  return { observe, valid }
}
