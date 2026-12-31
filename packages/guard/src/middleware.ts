import { createHash } from 'node:crypto'
import type {
  AgentContentPart,
  AgentMessage,
  PikkuAgentMiddlewareHooks,
} from '@pikku/core/agent'
import { pikkuAgentMiddleware } from '@pikku/core/middleware'
import type { AgentRunnerService } from '@pikku/core/services'
import { reviewScrubbed, type ReviewOptions } from './review.js'
import {
  isPlainObject,
  reviewText,
  scrub,
  wasTruncated,
  type ScrubOptions,
  type ScrubResult,
} from './scrub.js'

export type GuardRemovalReport = Pick<
  ScrubResult,
  'removals' | 'omittedRemovals'
> & {
  messageId?: string
  toolName?: string
}

export type GuardMiddlewareOptions = {
  scrub?: ScrubOptions
  /** Omit to use only deterministic scrubbing. Uses the singleton agentRunner. */
  review?: Omit<ReviewOptions, 'runner' | 'scrub'>
  /** Also review typed user text. By default it is only scrubbed. */
  reviewUserMessages?: boolean
  /** Synchronously report deterministic removals. Paths and decoded samples are untrusted. */
  onRemove?: (report: GuardRemovalReport) => void
  /** Select messages whose content is untrusted. Defaults to user and tool roles. */
  filterMessage?: (message: AgentMessage) => boolean
  /** Select tools whose results are untrusted. Defaults to all tools. */
  filterTool?: (toolName: string) => boolean
}

const withheld = '[Untrusted content withheld by guard]'
const REVIEW_CACHE_SIZE = 256
const DEFAULT_MIDDLEWARE_MAX_INPUT_LENGTH = 256_000

const isJsonToolValue = (value: unknown) => {
  if (value === null) return true
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return true
    case 'number':
      return Number.isFinite(value)
    case 'object':
      return Array.isArray(value)
        ? Object.getPrototypeOf(value) === Array.prototype
        : isPlainObject(value)
    default:
      return false
  }
}

type Source = Pick<GuardRemovalReport, 'messageId' | 'toolName'>

export const guardAgentMiddleware = ({
  scrub: scrubOptions,
  review: configuredReview,
  reviewUserMessages = false,
  onRemove,
  filterMessage = (message) =>
    message.role === 'user' || message.role === 'tool',
  filterTool = () => true,
}: GuardMiddlewareOptions = {}): PikkuAgentMiddlewareHooks => {
  const limits = {
    ...scrubOptions,
    maxInputLength:
      scrubOptions?.maxInputLength ?? DEFAULT_MIDDLEWARE_MAX_INPUT_LENGTH,
  }
  const reviewOptions = configuredReview && { ...configuredReview }
  const verdictsByRunner = new WeakMap<
    AgentRunnerService,
    Map<string, Promise<boolean>>
  >()
  const approve = async (runner: AgentRunnerService, cleaned: ScrubResult) => {
    if (!reviewOptions || wasTruncated(cleaned)) return false
    const hash = createHash('sha256')
      .update(reviewText(cleaned.content), 'utf16le')
      .digest('hex')
    let cache = verdictsByRunner.get(runner)
    if (!cache) verdictsByRunner.set(runner, (cache = new Map()))
    let pending = cache.get(hash)
    cache.delete(hash)
    if (!pending) {
      const entries = cache
      const evictFailure = () => {
        if (entries.get(hash) === pending) entries.delete(hash)
        return false
      }
      pending = reviewScrubbed(cleaned, { ...reviewOptions, runner }).then(
        (result) =>
          result.status === 'reviewed'
            ? result.verdict === 'safe'
            : evictFailure(),
        evictFailure
      )
    }
    cache.set(hash, pending)
    if (cache.size > REVIEW_CACHE_SIZE) cache.delete(cache.keys().next().value!)
    return pending
  }

  async function filter(
    runner: AgentRunnerService | undefined,
    value: string,
    source: Source,
    shouldReview?: boolean
  ): Promise<string>
  async function filter(
    runner: AgentRunnerService | undefined,
    value: unknown,
    source: Source,
    shouldReview?: boolean
  ): Promise<unknown>
  async function filter(
    runner: AgentRunnerService | undefined,
    value: unknown,
    source: Source,
    shouldReview = true
  ) {
    try {
      if (source.toolName !== undefined && !isJsonToolValue(value)) return value
      const cleaned = scrub(value, limits)
      const { removals, omittedRemovals } = cleaned
      const allowed =
        !shouldReview ||
        !reviewOptions ||
        (runner && (await approve(runner, cleaned)))
      if (removals.length) onRemove?.({ ...source, removals, omittedRemovals })
      if (allowed) return cleaned.content
    } catch {
      return withheld
    }
    return withheld
  }

  return pikkuAgentMiddleware({
    async modifyInput({ agentRunner }, { messages, instructions }) {
      const filtered: AgentMessage[] = []
      for (const message of messages) {
        if (!filterMessage(message)) {
          filtered.push(message)
          continue
        }
        const next = { ...message }
        const source = { messageId: message.id }
        const reviewTextPart = message.role !== 'user' || reviewUserMessages
        if (typeof message.content === 'string') {
          next.content = await filter(
            agentRunner,
            message.content,
            source,
            reviewTextPart
          )
        } else if (message.content) {
          const parts: AgentContentPart[] = []
          for (const part of message.content) {
            parts.push(
              part.type === 'text'
                ? {
                    ...part,
                    text: await filter(
                      agentRunner,
                      part.text,
                      source,
                      reviewTextPart
                    ),
                  }
                : part.type === 'data'
                  ? {
                      ...part,
                      data: await filter(agentRunner, part.data, source),
                    }
                  : part
            )
          }
          next.content = parts
        }
        if (message.toolResults) {
          next.toolResults = []
          for (const entry of message.toolResults) {
            next.toolResults.push(
              filterTool(entry.name)
                ? {
                    ...entry,
                    result: await filter(agentRunner, entry.result, {
                      ...source,
                      toolName: entry.name,
                    }),
                  }
                : entry
            )
          }
        }
        filtered.push(next)
      }
      return { messages: filtered, instructions }
    },
    async afterToolCall({ agentRunner }, { result, toolName }) {
      if (filterTool(toolName))
        return { result: await filter(agentRunner, result, { toolName }) }
    },
  })
}
