import {
  count,
  counters,
  record,
  projectUsage,
  terminalGuard,
  type ToolCall,
  type OriginalUsage,
} from './provider-evidence.js'
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4FinishReason,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from '@ai-sdk/provider'
import type { AgentRunnerParams, AgentStepResult } from '@pikku/core/services'

/** Resolved model identity. Credentials and billing authority belong to the host. */
export type LanguageModelRequest = {
  model: string
  provider: string
  upstreamModel: string
  stream: boolean
  tools: boolean
  structuredOutput: boolean
}

export type LanguageModelUsage = {
  inputTokens: number
  outputTokens: number
  uncachedTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  cacheWrite5mTokens?: number
  cacheWrite1hTokens?: number
  reasoningTokens?: number
}

export type LanguageModelEvidence = {
  outcome: 'completed' | 'failed' | 'cancelled' | 'unresolved'
  dispatched: boolean
  error?: 'conflicting_usage' | 'invalid_cost' | 'invalid_usage'
  providerRequestId?: string
  usage?: LanguageModelUsage
  /** Original usage.cost in the route's unit. Only the accounting service can verify its basis. */
  reportedCost?: string
}

/** Ephemeral input for a trusted, provider-specific upper-bound check. Never persisted. */
export type LanguageModelInput = Readonly<
  Pick<
    LanguageModelV4CallOptions,
    'prompt' | 'tools' | 'toolChoice' | 'responseFormat'
  >
>

export type LanguageModelMeter = {
  authorize(request: LanguageModelRequest): Promise<{
    maxOutputTokens?: number
    /** Persist the dispatch intent immediately before the single provider call. */
    beforeDispatch?(inputTokenBound?: number): Promise<void>
    /** Opt in only for a trusted local counter. Accounting sees the bound alone. */
    measureInput?(input: LanguageModelInput): number | Promise<number>
    /** Abort the provider when the admitted time expires. */
    timeoutMs?: number
    /** A committed receipt may supply the cost for the existing step result. */
    settle(
      evidence: LanguageModelEvidence
    ): Promise<{ costMicros: number } | void>
  }>
}

async function toolValidator(tools: AgentRunnerParams['tools']) {
  const seen = new Set<string>()
  const validators = new Map<
    string,
    { validate(value: unknown): { valid: boolean } }
  >()
  if (tools.length) {
    // Opt-in dependency. Validate before handing a complete call to the SDK executor.
    const { Validator } = await import('@cfworker/json-schema')
    for (const tool of tools)
      validators.set(tool.name, new Validator(tool.inputSchema))
  }
  return (call: ToolCall) => {
    const validator = validators.get(call.toolName)
    if (!validator || seen.has(call.toolCallId) || call.providerExecuted)
      return false
    seen.add(call.toolCallId)
    try {
      return validator.validate(JSON.parse(call.input)).valid
    } catch {
      return false
    }
  }
}

/**
 * One instance per agent step. Capture only the whitelisted provider evidence
 * before SDK normalization. The outer step owns the single terminal write,
 * including SDK parsing errors, consumer disconnects and failed tool output.
 */
export async function meteredLanguageCall(
  meter: LanguageModelMeter,
  model: LanguageModelV4,
  params: AgentRunnerParams,
  stream: boolean,
  invoke: (
    model: LanguageModelV4,
    signal: AbortSignal
  ) => Promise<AgentStepResult>
): Promise<AgentStepResult> {
  if (model.specificationVersion !== 'v4')
    throw new Error('Metering requires a Vercel V4 language model')
  // Compatible adapters can spread vendor options over the request body.
  for (const options of Object.values(params.providerOptions ?? {})) {
    for (const [name, value] of Object.entries(options)) {
      if (
        name !== 'reasoningEffort' ||
        typeof value !== 'string' ||
        !/^(none|minimal|low|medium|high|xhigh)$/.test(value)
      )
        throw new Error('Unsupported provider option on a metered model')
    }
  }
  const validTool = await toolValidator(params.tools)
  const { provider, modelId, supportedUrls } = model
  params.abortSignal?.throwIfAborted()
  const attempt = await meter.authorize({
    model: params.model,
    provider,
    upstreamModel: modelId,
    stream,
    tools: !!params.tools.length,
    structuredOutput: !!params.outputSchema && !params.tools.length,
  })
  const evidence: LanguageModelEvidence = {
    outcome: 'failed',
    dispatched: false,
  }
  const controller = new AbortController()
  const signals = [controller.signal]
  if (params.abortSignal) signals.push(params.abortSignal)
  if (
    count(attempt.timeoutMs) &&
    attempt.timeoutMs > 0 &&
    attempt.timeoutMs <= 2147483647
  )
    signals.push(AbortSignal.timeout(attempt.timeoutMs))
  else if (attempt.timeoutMs !== undefined)
    controller.abort(new Error('Invalid meter deadline'))
  const signal = AbortSignal.any(signals)
  let reader: ReadableStreamDefaultReader<LanguageModelV4StreamPart> | undefined
  let original: OriginalUsage | undefined
  const guard = terminalGuard()
  let failed = false
  let finished = false
  let upstreamEnded = false
  const requestId = (id: unknown) => {
    if (typeof id === 'string' && /^[A-Za-z0-9._:/-]{1,256}$/.test(id))
      evidence.providerRequestId ??= id
  }
  const raw = (value: unknown) => {
    const frame = record(value)
    if (frame && !guard.observe(frame)) failed = true
    const source = record(frame?.response) ?? frame
    const usage = record(source?.usage)
    if (!usage) return
    const projected = projectUsage(usage)
    if (original && JSON.stringify(original) !== JSON.stringify(projected))
      evidence.error = 'conflicting_usage'
    original = projected
    const cost = usage.cost
    if (cost == null) return
    if (
      (typeof cost === 'number' || typeof cost === 'string') &&
      /^[0-9]{1,18}(?:\.[0-9]{1,24})?(?:e[+-]?\d{1,2})?$/i.test(String(cost))
    ) {
      if (
        evidence.reportedCost !== undefined &&
        evidence.reportedCost !== String(cost)
      )
        evidence.error = 'conflicting_usage'
      else evidence.reportedCost = String(cost)
    } else evidence.error = 'invalid_cost'
  }
  const finish = (
    reason: LanguageModelV4FinishReason,
    usage: LanguageModelV4Usage
  ) => {
    if (finished || !['stop', 'length', 'tool-calls'].includes(reason.unified))
      failed = true
    finished = true
    evidence.usage ??= counters(usage, original)
    if (!evidence.usage && original) evidence.error ??= 'invalid_usage'
    if (evidence.error === 'conflicting_usage') {
      delete evidence.reportedCost
      delete evidence.usage
    }
    original = undefined
  }
  const dispatch = async (options: LanguageModelV4CallOptions) => {
    if (evidence.dispatched)
      throw new Error('A metered attempt cannot be repeated')
    signal.throwIfAborted()
    const { maxOutputTokens } = attempt
    if (
      maxOutputTokens !== undefined &&
      (!count(maxOutputTokens) || !maxOutputTokens)
    )
      throw new Error('Invalid output limit')
    const bound = await attempt.measureInput?.({
      prompt: options.prompt,
      tools: options.tools,
      toolChoice: options.toolChoice,
      responseFormat: options.responseFormat,
    })
    if (attempt.measureInput && !count(bound))
      throw new Error('Invalid input token bound')
    signal.throwIfAborted()
    await attempt.beforeDispatch?.(bound)
    signal.throwIfAborted()
    evidence.dispatched = true
    return {
      ...options,
      ...(maxOutputTokens === undefined
        ? {}
        : {
            maxOutputTokens: Math.min(
              options.maxOutputTokens ?? maxOutputTokens,
              maxOutputTokens
            ),
          }),
    }
  }
  const invalid = () =>
    new Error('Invalid or incomplete metered provider response')
  const decorated: LanguageModelV4 = {
    specificationVersion: 'v4',
    provider,
    modelId,
    supportedUrls,
    async doGenerate(options) {
      const result = await model.doGenerate(await dispatch(options))
      requestId(result.response?.headers?.['x-request-id'])
      requestId(result.response?.id)
      raw(result.response?.body)
      finish(result.finishReason, result.usage)
      signal.throwIfAborted()
      const calls = result.content.filter(
        (part): part is ToolCall => part.type === 'tool-call'
      )
      if (
        failed ||
        !guard.valid(result.finishReason.unified, calls) ||
        (calls.length > 0 && (!evidence.usage || evidence.error)) ||
        calls.some((call) => !validTool(call))
      )
        throw invalid()
      return result
    },
    async doStream(options) {
      const result = await model.doStream({
        ...(await dispatch(options)),
        includeRawChunks: true,
      })
      requestId(result.response?.headers?.['x-request-id'])
      const input = result.stream.getReader()
      reader = input
      if (signal.aborted) {
        await input.cancel()
        signal.throwIfAborted()
      }
      const calls: ToolCall[] = []
      let terminal:
        Extract<LanguageModelV4StreamPart, { type: 'finish' }> | undefined
      return {
        ...result,
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          async pull(output) {
            while (true) {
              const { done, value } = await input.read().catch((error) => {
                failed = true
                throw error
              })
              if (done) {
                signal.throwIfAborted()
                upstreamEnded = true
                if (
                  failed ||
                  !terminal ||
                  !guard.valid(terminal.finishReason.unified, calls) ||
                  (calls.length > 0 && (!evidence.usage || evidence.error))
                )
                  throw invalid()
                for (const call of calls) output.enqueue(call)
                output.enqueue(terminal)
                output.close()
                return
              }
              if (value.type === 'raw') {
                raw(value.rawValue)
                continue
              }
              if (value.type === 'error') {
                failed = true
                continue
              }
              if (value.type === 'response-metadata') requestId(value.id)
              if (value.type === 'finish') {
                finish(value.finishReason, value.usage)
                terminal = value
                continue
              }
              if (finished) failed = true
              if (value.type === 'tool-call') {
                if (!validTool(value)) failed = true
                else calls.push(value)
                continue
              }
              if (!failed) {
                output.enqueue(value)
                return
              }
            }
          },
          cancel: (reason) => input.cancel(reason),
        }),
      }
    },
  }
  const stop = () => {
    void reader?.cancel().catch(() => {})
  }
  signal.addEventListener('abort', stop, { once: true })
  let result: AgentStepResult
  try {
    signal.throwIfAborted()
    result = await invoke(decorated, signal)
    signal.throwIfAborted()
    if (failed || !finished) throw invalid()
    evidence.outcome = result.toolResults.some((r) => r.error)
      ? 'failed'
      : evidence.usage && !evidence.error
        ? 'completed'
        : 'unresolved'
  } catch (error) {
    if (signal.aborted || (reader && !upstreamEnded && !failed))
      evidence.outcome = 'cancelled'
    controller.abort()
    await attempt.settle(evidence)
    throw error
  } finally {
    signal.removeEventListener('abort', stop)
  }
  const receipt = await attempt.settle(evidence)
  if (receipt) result.cost = receipt.costMicros / 1_000_000
  return result
}
