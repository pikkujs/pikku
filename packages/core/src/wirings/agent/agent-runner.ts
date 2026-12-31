import { outgoingTraceparent } from '../../trace.js'
import {
  inAgentRunSpan,
  inModelCallSpan,
  recordAgentRunId,
} from './agent-span.js'
import type {
  AgentInput,
  AgentOutput,
  AgentStep,
  AgentMemoryConfig,
  CoreAgent,
  PikkuAgentMiddlewareHooks,
  AgentRunState,
} from './agent.types.js'
import type {
  AgentStepResult,
  AgentRunnerParams,
  AgentRunnerService,
} from '../../services/agent-runner-service.js'
import type { AgentStorageService } from '../../services/agent-storage-service.js'
import type { AgentRunStateService } from '../../services/agent-run-state-service.js'

import {
  saveMessages,
  resolveMemoryServices,
  loadContextMessages,
  trimMessages,
  getWorkingMemoryMiddleware,
} from './agent-memory.js'
import {
  prepareAgentRun,
  resolveAgent,
  buildInstructions,
  buildToolDefs,
  resolveOwnerResourceId,
  agentSessionScope,
  assertResourcePrincipalOwner,
  assertAgentAuthorized,
  resolveAgentRunner,
  type RunAgentParams,
} from './agent-prepare.js'
import { checkForApprovals, appendStepMessages } from './agent-stream.js'
import {
  AgentInterruptedError,
  isAbortError,
  persistOrphanedToolResults,
  registerInterruptibleRun,
  trackInterruptNote,
  trackToolExecution,
} from './agent-interrupt.js'
import { pikkuState, getSingletonServices } from '../../pikku-state.js'
import {
  applyInputMiddleware,
  describeApprovals,
  notifyAfterStep,
  toAccumulatedStep,
} from './agent-turn.js'
import {
  applyOutputMiddleware,
  finalizeAgentRun,
  lastUserMessageText,
} from './agent-finalize.js'
import { resolveAgentModel } from './agent-model-config.js'
import { validateAgentOutput } from './agent-output.js'
import { deniedToolResult, randomUUID } from './agent-utils.js'
import {
  approvalExpiresAt,
  refuseExpiredApprovals,
} from './agent-approval-expiry.js'

function stripNulls(obj: unknown): unknown {
  if (obj === null) return undefined
  if (Array.isArray(obj)) return obj.map(stripNulls)
  if (typeof obj !== 'object') return obj
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    if (value !== null) {
      result[key] = stripNulls(value)
    }
  }
  return result
}

function extractStructuredAssistantOutput(object: unknown): {
  text: string | null
  uiSpec: unknown | null
} {
  if (!object || typeof object !== 'object') {
    return { text: null, uiSpec: null }
  }

  const record = object as Record<string, unknown>
  return {
    text: typeof record.text === 'string' ? record.text : null,
    uiSpec: record.ui ?? null,
  }
}

/**
 * Runs an agent to completion: loads the thread, applies agent middleware, calls the model step by
 * step (up to the agent's `maxSteps`) and persists the messages and run state.
 *
 * Before anything runs, the agent's `auth`, `scopes` and `permissions` are checked against the
 * session, and `input.resourceId` is partitioned under the session principal (or an anonymous id
 * minted per request), so a caller cannot address another user's thread.
 *
 * @param agentName - The agent to run.
 * @param input - The user message, thread and resource ids, and optional model overrides.
 * @param params - The caller's session and credential access.
 * @param agentSessionMap - Sub-agent session ids, shared across delegated calls in one run.
 * @returns The run's text or structured output, its steps and usage. A run that needs approval or
 * a credential, or names RPCs that are not registered, returns `status: 'suspended'` instead.
 * @throws MissingSessionError when the agent requires auth and there is no session; ForbiddenError
 * for a scope or permission failure or a thread owned by someone else; AIProviderNotConfiguredError
 * when no `agentRunner` service is set.
 *
 * @example snippet: runAgentDirect
 */
export function runAgent(
  agentName: string,
  input: AgentInput,
  params: RunAgentParams,
  agentSessionMap?: Map<string, string>
): Promise<AgentOutput> {
  return inAgentRunSpan({ agentName }, params, (scoped) =>
    runAgentInSpan(agentName, input, scoped, agentSessionMap)
  )
}

async function runAgentInSpan(
  agentName: string,
  input: AgentInput,
  params: RunAgentParams,
  agentSessionMap?: Map<string, string>
): Promise<AgentOutput> {
  const sessionMap = agentSessionMap ?? new Map<string, string>()

  input = {
    ...input,
    resourceId: resolveOwnerResourceId(
      params,
      agentSessionScope(agentName),
      input.resourceId
    ),
  }

  const {
    agent,
    packageName,
    resolvedName,
    agentRunner,
    storage,
    memoryConfig,
    threadId,
    userMessage,
    runnerParams,
    maxSteps,
    missingRpcs,
    workingMemorySchemaName,
  } = await prepareAgentRun(agentName, input, params, sessionMap)

  runnerParams.agentId = agentName

  const singletonServices = getSingletonServices()
  const { agentRunState } = singletonServices
  if (!agentRunState) {
    throw new Error('AgentRunStateService not available in singletonServices')
  }

  if (missingRpcs.length > 0) {
    const runId = await agentRunState.createRun({
      agentName,
      threadId,
      resourceId: input.resourceId,
      status: 'suspended',
      suspendReason: 'rpc-missing',
      missingRpcs,
      usage: { inputTokens: 0, outputTokens: 0, model: agent.model },
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    recordAgentRunId(params, runId)
    return {
      runId,
      text: '',
      threadId,
      steps: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    }
  }

  const agentMiddlewares: PikkuAgentMiddlewareHooks[] = [
    ...getWorkingMemoryMiddleware(memoryConfig, storage, {
      threadId,
      workingMemorySchemaName,
      logger: singletonServices.logger,
      schemaService: singletonServices.schema,
    }),
    ...(agent.agentMiddleware ?? []),
  ]

  // One bag per run, shared by every middleware — see PikkuAgentMiddlewareHooks.
  const sharedNotes: Record<string, unknown> = {}

  const { messages: modifiedMessages, instructions: modifiedInstructions } =
    await applyInputMiddleware(
      agentMiddlewares,
      singletonServices,
      {
        messages: runnerParams.messages,
        instructions: runnerParams.instructions,
      },
      sharedNotes
    )
  runnerParams.messages = modifiedMessages
  runnerParams.instructions = modifiedInstructions

  // knowledge: decisions/internals/thread-history-records-the-transcript-not-the-audio.md
  const lastModified = modifiedMessages[modifiedMessages.length - 1]
  const persistedUserMessage =
    lastModified?.id === userMessage.id ? lastModified : userMessage

  const runId = await agentRunState.createRun({
    agentName,
    threadId,
    resourceId: input.resourceId,
    status: 'running',
    usage: { inputTokens: 0, outputTokens: 0, model: agent.model },
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  recordAgentRunId(params, runId)

  // knowledge: decisions/internals/a-non-streaming-agent-run-registers-with-airunstate-too.md
  const interruptHandle = registerInterruptibleRun(runId)
  runnerParams.abortSignal = interruptHandle.signal
  runnerParams.tools = trackToolExecution(runnerParams.tools, interruptHandle)

  try {
    const accumulatedSteps: AgentStep[] = []
    const totalUsage = { inputTokens: 0, outputTokens: 0 }
    let lastStepResult: AgentStepResult | null = null

    for (let step = 0; step < maxSteps; step++) {
      if (agent.prepareStep) {
        let stopped = false
        await agent.prepareStep({
          stepNumber: step,
          messages: runnerParams.messages,
          tools: runnerParams.tools,
          toolChoice: runnerParams.toolChoice,
          model: runnerParams.model,
          stop: () => {
            stopped = true
          },
        })
        if (stopped) break
      }

      const stepResult = await inModelCallSpan(params, runnerParams.model, () =>
        agentRunner.run(runnerParams)
      )
      lastStepResult = stepResult

      totalUsage.inputTokens += stepResult.usage.inputTokens
      totalUsage.outputTokens += stepResult.usage.outputTokens

      await notifyAfterStep(
        agentMiddlewares,
        singletonServices,
        step,
        stepResult
      )

      accumulatedSteps.push(toAccumulatedStep(stepResult))

      if (stepResult.toolCalls.length === 0) break

      const approvalsNeeded = checkForApprovals(stepResult, runnerParams.tools)
      if (approvalsNeeded.length > 0) {
        await describeApprovals(approvalsNeeded, runnerParams.tools)

        const expiresAt = approvalExpiresAt(agent)
        const pendingApprovals = approvalsNeeded.map((a) =>
          a.agentRunId
            ? {
                type: 'agent-call' as const,
                toolCallId: a.toolCallId,
                agentName: a.toolName,
                agentRunId: a.agentRunId,
                displayToolName: a.displayToolName ?? a.toolName,
                displayArgs: a.displayArgs ?? a.args,
                expiresAt,
              }
            : {
                type: 'tool-call' as const,
                toolCallId: a.toolCallId,
                toolName: a.toolName,
                args: a.args,
                expiresAt,
              }
        )

        const completedStepsForSave = accumulatedSteps.slice(0, -1)
        await saveMessages(
          storage,
          threadId,
          input.resourceId,
          memoryConfig,
          persistedUserMessage,
          { text: '', steps: completedStepsForSave }
        )

        if (storage) {
          await storage.saveMessages(threadId, [
            {
              id: randomUUID(),
              role: 'assistant',
              toolCalls: stepResult.toolCalls.map((tc) => ({
                id: tc.toolCallId,
                name: tc.toolName,
                args: tc.args as Record<string, unknown>,
              })),
              createdAt: new Date(),
            },
          ])
        }

        await agentRunState.updateRun(runId, {
          status: 'suspended',
          suspendReason: 'approval',
          pendingApprovals,
          usage: { ...totalUsage, model: agent.model },
        })

        const suspendedFinalText = lastStepResult?.text ?? ''
        return {
          runId,
          text: suspendedFinalText,
          threadId,
          steps: accumulatedSteps,
          usage: totalUsage,
          status: 'suspended',
          pendingApprovals: approvalsNeeded.map((a) => ({
            toolCallId: a.toolCallId,
            toolName: a.displayToolName ?? a.toolName,
            args: a.displayArgs ?? a.args,
            reason: a.reason,
            runId,
          })),
        }
      }

      appendStepMessages(runnerParams, stepResult)
    }

    const finalObject = await validateAgentOutput(
      agentName,
      pikkuState(packageName, 'agent', 'agentsMeta')[resolvedName]
        ?.outputSchema,
      lastStepResult?.object,
      packageName
    )
    const structuredOutput = extractStructuredAssistantOutput(finalObject)
    const finalText = structuredOutput.text ?? lastStepResult?.text ?? ''

    const result = {
      text: finalText,
      steps: accumulatedSteps,
    }

    const { text: outputText, steps: outputSteps } =
      await applyOutputMiddleware(agentMiddlewares, singletonServices, {
        text: finalText,
        messages: runnerParams.messages,
        steps: result.steps,
        usage: totalUsage,
      })

    await saveMessages(
      storage,
      threadId,
      input.resourceId,
      memoryConfig,
      persistedUserMessage,
      {
        text: outputText,
        steps: outputSteps,
        uiSpec: structuredOutput.uiSpec,
      }
    )

    await finalizeAgentRun(agentRunState, {
      traceparent: outgoingTraceparent({ trace: params.trace }),
      runId,
      agentName,
      threadId,
      resourceId: input.resourceId,
      input: lastUserMessageText(runnerParams.messages),
      text: outputText,
      steps: outputSteps,
      usage: { ...totalUsage, model: agent.model },
    })

    return {
      runId,
      text: outputText,
      object: finalObject,
      threadId,
      steps: outputSteps,
      usage: totalUsage,
    }
  } catch (error) {
    // knowledge: decisions/internals/an-agent-interrupt-is-not-a-failure.md
    const interruption = interruptHandle.interruption
    if (interruption || isAbortError(error)) {
      await agentRunState.updateRun(runId, { status: 'interrupted' })
      if (storage) {
        trackInterruptNote(
          threadId,
          persistOrphanedToolResults(interruptHandle, storage, threadId)
        )
      }
      throw new AgentInterruptedError(runId, interruption ?? { reason: 'user' })
    }
    for (const mw of agentMiddlewares) {
      if (mw.onError) {
        try {
          await mw.onError(singletonServices, {
            error: error instanceof Error ? error : new Error(String(error)),
            stepNumber: -1,
            messages: runnerParams.messages,
          })
        } catch {}
      }
    }
    await agentRunState.updateRun(runId, {
      status: 'failed',
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    throw error
  } finally {
    interruptHandle.release()
  }
}

/**
 * Answers pending approvals on a suspended run and runs it to completion without streaming. Backs
 * `rpc.agent.approve`.
 *
 * Only the run's owner may resume it, and the agent is re-authorized. Each approval is claimed
 * atomically, so concurrent callers cannot run the same tool twice.
 *
 * @param runId - The suspended run.
 * @param approvals - The decision for each pending tool call.
 * @param params - The caller's session.
 * @returns The run's final output, or `status: 'suspended'` again if more approvals are needed.
 * @throws ForbiddenError when the caller does not own the run; Error when the run is missing, not
 * suspended, or every approval was already claimed.
 */
export async function resumeAgentSync(
  runId: string,
  approvals: { toolCallId: string; approved: boolean }[],
  params: RunAgentParams
): Promise<AgentOutput> {
  const singletonServices = getSingletonServices()
  const { agentRunState } = singletonServices
  if (!agentRunState) {
    throw new Error('AgentRunStateService not available in singletonServices')
  }

  const run = await agentRunState.getRun(runId)
  if (!run) throw new Error(`No run found for runId ${runId}`)
  assertResourcePrincipalOwner(
    params,
    agentSessionScope(run.agentName),
    run.resourceId,
    'run'
  )
  if (run.status !== 'suspended') {
    throw new Error(`Run ${runId} is not suspended (status: ${run.status})`)
  }

  const { agent, packageName, resolvedName } = resolveAgent(run.agentName)

  await assertAgentAuthorized(agent, params, packageName)

  return inAgentRunSpan(
    { agentName: run.agentName, runId },
    params,
    async (params) => {
      const { storage } = resolveMemoryServices(agent, singletonServices)
      const memoryConfig = agent.memory
      const agentRunner = await resolveAgentRunner(singletonServices, params)

      const approvedIds = new Set(
        approvals.filter((a) => a.approved).map((a) => a.toolCallId)
      )
      const rejectedIds = new Set(
        approvals.filter((a) => !a.approved).map((a) => a.toolCallId)
      )

      const savedPendingApprovals = [...(run.pendingApprovals ?? [])]

      const pendingIds = new Set(savedPendingApprovals.map((p) => p.toolCallId))
      const foreignIds = approvals
        .map((a) => a.toolCallId)
        .filter((toolCallId) => !pendingIds.has(toolCallId))
      if (foreignIds.length > 0) {
        throw new Error(
          `No pending approval for toolCallId ${foreignIds.join(', ')} on run ${runId}`
        )
      }

      const answeredIds = new Set(approvals.map((a) => a.toolCallId))
      await refuseExpiredApprovals(
        agentRunState,
        runId,
        savedPendingApprovals.filter((p) => answeredIds.has(p.toolCallId))
      )

      // The read above is not a claim — concurrent resumes all see the same pending
      // list. `resolveApproval` is the claim, and only the caller it returns true
      // for may run the tool.
      const claimedIds = new Set<string>()
      for (const { toolCallId, approved } of approvals) {
        const claimed = await agentRunState.resolveApproval({
          runId,
          toolCallId,
          status: approved ? 'approved' : 'denied',
        })
        if (claimed) {
          claimedIds.add(toolCallId)
        }
      }

      if (approvals.length > 0 && claimedIds.size === 0) {
        throw new Error(
          `Approvals for run ${runId} were already resolved by another caller`
        )
      }

      const { tools } = await buildToolDefs(
        params,
        new Map<string, string>(),
        run.resourceId,
        resolvedName,
        packageName,
        undefined,
        agent.agentMiddleware ?? []
      )

      const toolCallMessages: {
        toolCallId: string
        toolName: string
        args: any
        result: string
        error?: string
      }[] = []

      for (const pending of savedPendingApprovals) {
        if (pending.type !== 'tool-call') continue

        const toolCallId = pending.toolCallId
        if (!claimedIds.has(toolCallId)) continue

        let resultStr: string
        let toolError: string | undefined

        if (rejectedIds.has(toolCallId)) {
          resultStr = deniedToolResult()
        } else if (approvedIds.has(toolCallId)) {
          const matchingTool = tools.find((t) => t.name === pending.toolName)
          if (!matchingTool) {
            throw new Error(
              `Tool "${pending.toolName}" not found in agent definition`
            )
          }
          const rawArgs =
            typeof pending.args === 'string'
              ? JSON.parse(pending.args)
              : pending.args
          const toolArgs = stripNulls(rawArgs) ?? {}
          try {
            const toolResult = await matchingTool.execute(toolArgs)
            resultStr =
              typeof toolResult === 'string'
                ? toolResult
                : JSON.stringify(toolResult)
          } catch (err: any) {
            if (err?.payload?.error === 'missing_credential') {
              resultStr = JSON.stringify(err.payload)
            } else {
              toolError = err instanceof Error ? err.message : String(err)
              resultStr = `Error: ${toolError}`
            }
          }
        } else {
          continue
        }

        toolCallMessages.push({
          toolCallId,
          toolName: pending.toolName,
          args:
            typeof pending.args === 'string'
              ? JSON.parse(pending.args)
              : pending.args,
          result: resultStr,
          ...(toolError ? { error: toolError } : {}),
        })
      }

      if (storage && toolCallMessages.length > 0) {
        await storage.saveMessages(run.threadId, [
          {
            id: randomUUID(),
            role: 'tool',
            toolResults: toolCallMessages.map((tc) => ({
              id: tc.toolCallId,
              name: tc.toolName,
              result: tc.result,
            })),
            createdAt: new Date(),
          },
        ])
      }

      await agentRunState.updateRun(runId, { status: 'running' })

      return continueAfterToolResultSync(
        run,
        agent,
        packageName,
        resolvedName,
        storage,
        memoryConfig,
        agentRunner,
        params,
        agentRunState,
        // The approved tools were executed here, before the model was re-entered,
        // so they belong to the run's step record — otherwise a tool that failed
        // after approval leaves no trace on the run at all.
        toolCallMessages.length > 0
          ? {
              usage: { inputTokens: 0, outputTokens: 0 },
              toolCalls: toolCallMessages.map((tc) => ({
                name: tc.toolName,
                args: (tc.args ?? {}) as Record<string, unknown>,
                result: tc.result,
                ...(tc.error ? { error: tc.error } : {}),
              })),
            }
          : undefined
      )
    }
  )
}

async function continueAfterToolResultSync(
  run: AgentRunState,
  agent: CoreAgent,
  packageName: string | null,
  resolvedName: string,
  storage: AgentStorageService | undefined,
  memoryConfig: AgentMemoryConfig | undefined,
  agentRunner: AgentRunnerService,
  params: RunAgentParams,
  agentRunState: AgentRunStateService,
  resumedToolStep?: AgentStep
): Promise<AgentOutput> {
  const singletonServices = getSingletonServices()
  const agentsMeta = pikkuState(packageName, 'agent', 'agentsMeta')
  const meta = agentsMeta[resolvedName]
  const workingMemorySchemaName = meta?.workingMemorySchema ?? null

  const messages = storage
    ? await storage.getMessages(run.threadId, {
        lastN: memoryConfig?.lastMessages ?? 20,
      })
    : []

  const workingMemoryJsonSchema = workingMemorySchemaName
    ? pikkuState(packageName, 'misc', 'schemas').get(workingMemorySchemaName)
    : undefined

  const contextMessages = await loadContextMessages(
    memoryConfig,
    storage,
    { message: '', threadId: run.threadId, resourceId: run.resourceId },
    workingMemoryJsonSchema
  )

  const allMessages = [...contextMessages, ...messages]
  const trimmedMessages = trimMessages(allMessages)

  const instructions = await buildInstructions(resolvedName, packageName)

  const agentMiddlewares: PikkuAgentMiddlewareHooks[] = [
    ...getWorkingMemoryMiddleware(memoryConfig, storage, {
      threadId: run.threadId,
      workingMemorySchemaName,
      logger: singletonServices.logger,
      schemaService: singletonServices.schema,
    }),
    ...(agent.agentMiddleware ?? []),
  ]
  // One bag per run, shared by every middleware — see PikkuAgentMiddlewareHooks.
  const sharedNotes: Record<string, unknown> = {}

  const { messages: modifiedMessages, instructions: modifiedInstructions } =
    await applyInputMiddleware(
      agentMiddlewares,
      singletonServices,
      { messages: trimmedMessages, instructions: instructions },
      sharedNotes
    )

  const { tools: resumeTools } = await buildToolDefs(
    params,
    new Map<string, string>(),
    run.resourceId,
    resolvedName,
    packageName,
    undefined,
    agentMiddlewares
  )

  const resolved = await resolveAgentModel(resolvedName, agent, {
    packageName,
    resolver: singletonServices.agentModelResolver,
    tools: resumeTools.length > 0,
    stream: false,
    json_schema: !!meta?.outputSchema,
  })
  const maxSteps = resolved.maxSteps ?? 10

  const runnerParams: AgentRunnerParams = {
    model: resolved.model,
    temperature: resolved.temperature,
    instructions: modifiedInstructions,
    messages: modifiedMessages,
    tools: resumeTools,
    maxSteps: 1,
    toolChoice: (agent.toolChoice ?? 'auto') as 'auto' | 'required' | 'none',
    providerOptions: agent.providerOptions,
    outputSchema: meta?.outputSchema
      ? pikkuState(packageName, 'misc', 'schemas').get(meta.outputSchema)
      : undefined,
    agentId: run.agentName,
  }

  // A resumed run keeps its original runId, so the handle registered for the
  // first leg is long gone — an approval that kicks off more generation has to
  // be interruptible on its own terms.
  const interruptHandle = registerInterruptibleRun(run.runId)
  runnerParams.abortSignal = interruptHandle.signal
  runnerParams.tools = trackToolExecution(runnerParams.tools, interruptHandle)

  try {
    // Kept out of `accumulatedSteps` deliberately: that array drives
    // `saveMessages`, and the approved tool's messages were already written to
    // the thread before the model was re-entered. It belongs to the run's step
    // record, not to persistence.
    const withResumedStep = (steps: AgentStep[]): AgentStep[] =>
      resumedToolStep ? [resumedToolStep, ...steps] : steps

    const accumulatedSteps: AgentStep[] = []
    const totalUsage = { inputTokens: 0, outputTokens: 0 }
    let lastStepResult: AgentStepResult | null = null

    for (let step = 0; step < maxSteps; step++) {
      const stepResult = await inModelCallSpan(params, runnerParams.model, () =>
        agentRunner.run(runnerParams)
      )
      lastStepResult = stepResult

      totalUsage.inputTokens += stepResult.usage.inputTokens
      totalUsage.outputTokens += stepResult.usage.outputTokens

      await notifyAfterStep(
        agentMiddlewares,
        singletonServices,
        step,
        stepResult
      )

      accumulatedSteps.push(toAccumulatedStep(stepResult))

      if (stepResult.toolCalls.length === 0) break

      const approvalsNeeded = checkForApprovals(stepResult, runnerParams.tools)
      if (approvalsNeeded.length > 0) {
        await describeApprovals(approvalsNeeded, runnerParams.tools)

        const expiresAt = approvalExpiresAt(agent)
        const pendingApprovals = approvalsNeeded.map((a) =>
          a.agentRunId
            ? {
                type: 'agent-call' as const,
                toolCallId: a.toolCallId,
                agentName: a.toolName,
                agentRunId: a.agentRunId,
                displayToolName: a.displayToolName ?? a.toolName,
                displayArgs: a.displayArgs ?? a.args,
                expiresAt,
              }
            : {
                type: 'tool-call' as const,
                toolCallId: a.toolCallId,
                toolName: a.toolName,
                args: a.args,
                expiresAt,
              }
        )

        const completedSteps = accumulatedSteps.slice(0, -1)
        if (completedSteps.length > 0) {
          await saveMessages(
            storage,
            run.threadId,
            run.resourceId,
            memoryConfig,
            null,
            { text: '', steps: completedSteps }
          )
        }

        if (storage) {
          await storage.saveMessages(run.threadId, [
            {
              id: randomUUID(),
              role: 'assistant',
              toolCalls: stepResult.toolCalls.map((tc) => ({
                id: tc.toolCallId,
                name: tc.toolName,
                args: tc.args as Record<string, unknown>,
              })),
              createdAt: new Date(),
            },
          ])
        }

        await agentRunState.updateRun(run.runId, {
          status: 'suspended',
          suspendReason: 'approval',
          pendingApprovals,
          usage: { ...totalUsage, model: agent.model },
        })

        const suspendedText = lastStepResult?.text ?? ''
        return {
          runId: run.runId,
          text: suspendedText,
          threadId: run.threadId,
          steps: withResumedStep(accumulatedSteps),
          usage: totalUsage,
          status: 'suspended',
          pendingApprovals: approvalsNeeded.map((a) => ({
            toolCallId: a.toolCallId,
            toolName: a.displayToolName ?? a.toolName,
            args: a.displayArgs ?? a.args,
            reason: a.reason,
            runId: run.runId,
          })),
        }
      }

      appendStepMessages(runnerParams, stepResult)
    }

    const finalText = lastStepResult?.text ?? ''
    const finalObject = await validateAgentOutput(
      run.agentName,
      meta?.outputSchema,
      lastStepResult?.object,
      packageName
    )

    const result = {
      text: finalText,
      steps: accumulatedSteps,
    }

    const { text: outputText, steps: outputSteps } =
      await applyOutputMiddleware(agentMiddlewares, singletonServices, {
        text: finalText,
        messages: runnerParams.messages,
        steps: withResumedStep(result.steps),
        usage: totalUsage,
      })

    await saveMessages(
      storage,
      run.threadId,
      run.resourceId,
      memoryConfig,
      null,
      {
        text: outputText,
        // The approved tool's messages were written before the model was
        // re-entered, so only the steps this leg generated are persisted here.
        steps: accumulatedSteps,
      }
    )

    await finalizeAgentRun(agentRunState, {
      traceparent: outgoingTraceparent({ trace: params.trace }),
      runId: run.runId,
      agentName: resolvedName,
      threadId: run.threadId,
      resourceId: run.resourceId,
      input: lastUserMessageText(runnerParams.messages),
      text: outputText,
      steps: outputSteps,
      usage: { ...totalUsage, model: agent.model },
    })

    return {
      runId: run.runId,
      text: outputText,
      object: finalObject,
      threadId: run.threadId,
      steps: outputSteps,
      usage: totalUsage,
    }
  } catch (error) {
    const interruption = interruptHandle.interruption
    if (interruption || isAbortError(error)) {
      await agentRunState.updateRun(run.runId, { status: 'interrupted' })
      if (storage) {
        trackInterruptNote(
          run.threadId,
          persistOrphanedToolResults(interruptHandle, storage, run.threadId)
        )
      }
      throw new AgentInterruptedError(
        run.runId,
        interruption ?? { reason: 'user' }
      )
    }
    for (const mw of agentMiddlewares) {
      if (mw.onError) {
        try {
          await mw.onError(singletonServices, {
            error: error instanceof Error ? error : new Error(String(error)),
            stepNumber: -1,
            messages: runnerParams.messages,
          })
        } catch {}
      }
    }
    await agentRunState.updateRun(run.runId, {
      status: 'failed',
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    throw error
  } finally {
    interruptHandle.release()
  }
}
