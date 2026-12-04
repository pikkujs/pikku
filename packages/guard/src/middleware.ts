import type {
  AgentContentPart,
  AgentMessage,
  PikkuAgentMiddlewareHooks,
} from '@pikku/core/agent'
import { pikkuAgentMiddleware } from '@pikku/core/middleware'
import type { AgentRunnerService } from '@pikku/core/services'
import { reviewScrubbed, type ReviewOptions } from './review.js'
import { scrub, type ScrubOptions } from './scrub.js'

export type GuardMiddlewareOptions = {
  scrub?: ScrubOptions
  /** Omit to use only deterministic scrubbing. Uses the singleton agentRunner. */
  review?: Omit<ReviewOptions, 'runner' | 'scrub'>
  /** Select messages whose content is untrusted. Defaults to user and tool roles. */
  filterMessage?: (message: AgentMessage) => boolean
  /** Select tools whose results are untrusted. Defaults to all tools. */
  filterTool?: (toolName: string) => boolean
}

const withheld = '[Untrusted content withheld by guard]'

export const guardAgentMiddleware = ({
  scrub: scrubOptions,
  review: reviewOptions,
  filterMessage = (message) =>
    message.role === 'user' || message.role === 'tool',
  filterTool = () => true,
}: GuardMiddlewareOptions = {}): PikkuAgentMiddlewareHooks => {
  async function filter(
    runner: AgentRunnerService | undefined,
    value: string
  ): Promise<string>
  async function filter(
    runner: AgentRunnerService | undefined,
    value: unknown
  ): Promise<unknown>
  async function filter(
    runner: AgentRunnerService | undefined,
    value: unknown
  ) {
    try {
      const cleaned = scrub(value, scrubOptions)
      if (!reviewOptions) return cleaned.content
      if (runner) {
        const result = await reviewScrubbed(cleaned, {
          ...reviewOptions,
          runner,
        })
        if (result.status === 'reviewed' && result.verdict === 'safe')
          return cleaned.content
      }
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
        if (typeof message.content === 'string') {
          next.content = await filter(agentRunner, message.content)
        } else if (message.content) {
          const parts: AgentContentPart[] = []
          for (const part of message.content) {
            parts.push(
              part.type === 'text'
                ? { ...part, text: await filter(agentRunner, part.text) }
                : part.type === 'data'
                  ? { ...part, data: await filter(agentRunner, part.data) }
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
                ? { ...entry, result: await filter(agentRunner, entry.result) }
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
        return { result: await filter(agentRunner, result) }
    },
  })
}
