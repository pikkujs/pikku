import type {
  CorePermissionGroup,
  CorePikkuPermission,
} from '../../function/functions.types.js'
import type {
  CorePikkuMiddleware,
  MiddlewareMetadata,
} from '../../middleware/middleware.types.js'
import type { AbortScope } from '../../function/abort-scope.js'
import type { CoreSingletonServices } from '../../types/core.types.js'
import type { PermissionMetadata } from '../../function/function-meta.types.js'
import type { AIProviderOptions } from '../../services/agent-runner-service.js'
import type { PikkuChannel } from '../channel/channel.types.js'
import type { CorePikkuChannelMiddleware } from '../channel/channel.types.js'
import type { ApprovalPolicy } from '../channel/channel-rpc.js'
import type { PikkuRawWire } from '../../types/core.types.js'
import type { PikkuRPC } from '../rpc/rpc-types.js'
import type { SessionService } from '../../services/user-session-service.js'
import type { CoreUserSession } from '../../types/core.types.js'

/**
 * What `wire.rpc.agent` needs from the invocation: the caller's session service.
 * @internal
 */
export type AgentRPCOptions = {
  sessionService?: SessionService<CoreUserSession>
}

/**
 * Builds `wire.rpc.agent`. Registered by `agent-rpc.ts` when a unit imports
 * `@pikku/core/agent`, so the RPC primitive can offer the agent surface
 * without naming the agent runtime.
 */
export type AgentRPCFactory = (
  wire: PikkuRawWire,
  options: AgentRPCOptions,
  /** Build `rpc.exposedAgent`: every call first requires the agent to be `expose: true`. */
  exposed?: boolean
) => PikkuRPC['exposedAgent']

/**
 * A conversation thread. `resourceId` is its owner partition: the session principal, or a
 * `principal:` sub-partition of it.
 */
export interface AgentThread {
  id: string
  resourceId: string
  title?: string
  metadata?: Record<string, unknown>
  createdAt: Date
  updatedAt: Date
}

/** One part of a multi-part message: text, an image, a file (audio included) or named data. */
export type AgentContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; data?: string; url?: string; mediaType?: string }
  | {
      type: 'file'
      data?: string
      url?: string
      mediaType: string
      filename?: string
    }
  | {
      type: 'data'
      name: string
      data: unknown
    }
  | {
      type: 'generative-ui'
      spec: unknown
    }

export interface AgentToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export interface AgentToolResult {
  id: string
  name: string
  result: string
  /**
   * Set when the tool threw rather than returned. Carried separately from
   * `result`, which is a rendered string by the time it is persisted — a tool
   * may legitimately return text beginning `Error:`, so the prefix cannot be
   * read as a failure signal.
   */
  error?: string
}

/** A message on an agent thread, as stored and as sent to the model. */
export interface AgentMessage {
  id: string
  role: 'system' | 'user' | 'assistant' | 'tool'
  content?: string | AgentContentPart[]
  toolCalls?: AgentToolCall[]
  toolResults?: AgentToolResult[]
  reasoningContent?: string
  /**
   * Set on an assistant message whose generation was cut short by
   * an interrupt — the text is a mid-sentence fragment, not a reply.
   * Carried into the next turn's context so the model can see it said only
   * this much before being talked over, and decide for itself whether to
   * resume, restate or move on. Storage that drops unknown fields loses the
   * marker but keeps the fragment, which degrades to a truncated reply.
   */
  interrupted?: boolean
  /**
   * Set on a tool message whose result arrived after the run was interrupted,
   * so the model never got to describe it. The work happened; only the reply
   * about it was lost. It is ordinary thread context on the next turn — the
   * model raises it unprompted ("that deploy did go through") rather than the
   * result being silently dropped or replayed as a fresh tool call.
   */
  undelivered?: boolean
  createdAt: Date
}

/** One model step of a run: its token usage and the tool calls it made. */
export interface AgentStep {
  usage: { inputTokens: number; outputTokens: number }
  toolCalls?: {
    name: string
    args: Record<string, unknown>
    result: string
    /** The failure message, when the tool threw rather than returned. */
    error?: string
  }[]
}

export interface AgentInputAttachment {
  type: 'image' | 'file'
  data?: string
  url?: string
  mediaType?: string
  filename?: string
}

/**
 * What a caller sends to run an agent. `resourceId` is partitioned under the session principal
 * before use, so it cannot address another user's threads.
 */
export interface AgentInput {
  /** What the person says to the agent. */
  message: string
  /** The conversation this message belongs to. Reuse it to continue one. */
  threadId: string
  /** Whose memory to use, within the caller's own. */
  resourceId: string
  /** Images and files sent with the message. */
  attachments?: AgentInputAttachment[]
  /** Overrides the model for this run in packages without defineModel declarations. */
  model?: string
  /** Overrides the agent's temperature for this run. */
  temperature?: number
  /** Structured context injected into the system instructions for this request.
   *  Use to provide upfront state (e.g. current org/project/branch/deployment)
   *  so the agent can call tools without asking the user for identifiers. */
  context?: string
}

export interface AgentOutput {
  runId: string
  text: string
  object?: unknown
  threadId: string
  steps: AgentStep[]
  usage: { inputTokens: number; outputTokens: number }
  status?: 'completed' | 'suspended'
  pendingApprovals?: Array<{
    toolCallId: string
    toolName: string
    args: unknown
    reason?: string
    runId: string
  }>
}

/**
 * How an agent's threads/runs are owned and partitioned.
 * - `'user'` (default): owner is the authenticated `session.userId`; the caller's
 *   `resourceId` becomes a sub-partition within that user (`userId:resourceId`).
 * - `'org'`: owner is the authenticated `session.orgId` (`orgId:resourceId`), so
 *   threads are shared across everyone in the org. Requires a session with an org
 *   (e.g. Better Auth's `organization` plugin) — otherwise access is denied.
 *
 * The trusted principal is always the prefix, so a client-supplied `resourceId`
 * can sub-divide within the caller's own boundary but can never widen access to
 * another user's or org's threads.
 */
export type SessionScope = 'user' | 'org'

/**
 * `ApprovalPolicy` is shared with channel capabilities, but `Partial` here:
 * absent `needsApproval` means "do not ask", which is safe because a tool is
 * written by whoever runs the server it executes on. A capability runs on
 * someone else's machine, so it requires the field instead.
 */
export interface AgentToolDef extends Partial<ApprovalPolicy> {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /**
   * `options.abortScope` is supplied by the interrupt tracker and must be put
   * on the wire of whatever this runs, so `beginChanges()` can observe it.
   */
  execute: (
    input: unknown,
    options?: { abortScope?: AbortScope }
  ) => Promise<unknown>
  /**
   * Mirrors the pikku function's `readonly` flag. A read that gets interrupted
   * is discarded rather than reported: nothing changed, and by the next turn
   * the data may be stale anyway — re-reading is cheaper than explaining a
   * result the user never asked to hear about.
   */
  readonly?: boolean
  /**
   * Set only by the framework on sub-agent delegating tools. Such a tool may
   * legitimately return an `__approvalRequired` marker to forward a nested
   * sub-agent approval. The marker is honored ONLY from a tool with this flag —
   * a plain tool's output (which an attacker may influence) can never forge an
   * approval request. See `checkForApprovals`.
   */
  forwardsApproval?: boolean
}

/**
 * Hooks an agent middleware can implement: rewrite the model input, observe each step, transform
 * the output stream, or handle errors. Build one with `pikkuAgentMiddleware`.
 */
export interface PikkuAgentMiddlewareHooks<
  State extends Record<string, unknown> = Record<string, unknown>,
  SingletonServices extends CoreSingletonServices = CoreSingletonServices,
> {
  /** Rewrites what the model is about to see — messages and instructions — before each turn. */
  modifyInput?: (
    services: SingletonServices,
    ctx: {
      messages: AgentMessage[]
      instructions: string
      /**
       * Notes about this run that every middleware can read and write, as
       * opposed to {@link modifyOutputStream}'s `state`, which is private to
       * one middleware.
       *
       * It exists because middlewares transform the turn for each other, and
       * the transformation can destroy what a later one needed to know. Voice
       * is the case in point: `voiceInput` replaces the user's audio with its
       * transcript, so by the time anything downstream looks, the turn is
       * indistinguishable from one that was typed — and whether it was typed is
       * exactly what `voiceOutput` needs in order to decide whether to answer
       * aloud. Only the middleware that consumed the audio can still say so.
       *
       * Namespace what you put here (`voice:spokenTurn`); it is one bag for
       * everybody. Cleared between runs.
       */
      shared: Record<string, unknown>
    }
  ) =>
    | Promise<{ messages: AgentMessage[]; instructions: string }>
    | { messages: AgentMessage[]; instructions: string }

  /** Sees the model's output as it streams, for redaction or live inspection. Keeps its own `state` across chunks, unlike the shared run notes. */
  modifyOutputStream?: (
    services: SingletonServices,
    ctx: {
      event: AgentStreamEvent
      allEvents: readonly AgentStreamEvent[]
      /** Private to this middleware, for this run. Cross-middleware facts go in `shared`. */
      state: State
      /** Per-run notes shared with every middleware — see {@link modifyInput}. */
      shared: Record<string, unknown>
      /**
       * Push an event into the stream *after* this call has returned.
       *
       * Returning events blocks the stream until the hook resolves, which is
       * right for anything derived from the event and wrong for anything slow.
       * Speech is the motivating case: awaiting a text-to-speech call before
       * returning the text delta stalls the reader at every full stop and
       * serialises synthesis behind playback. Return the text immediately,
       * start the slow work, and `emit` its result when it lands.
       *
       * Ordering among emitted events is the caller's problem — chain them if
       * it matters — and a hook that emits must make sure anything still
       * outstanding has landed before it lets `done` through.
       */
      emit: (event: AgentStreamEvent) => Promise<void>
      /**
       * Aborts when the run is interrupted. Pass it to any provider call the
       * hook makes: work started for a reply the user has already talked over
       * is billed but never heard.
       */
      signal?: AbortSignal
    }
  ) =>
    | Promise<AgentStreamEvent | AgentStreamEvent[] | null>
    | AgentStreamEvent
    | AgentStreamEvent[]
    | null

  /**
   * The last chance to rewrite what the run produced, before it is persisted
   * and returned.
   *
   * It does **not** run on a streamed run: there the text has already reached
   * the client and each step is flushed to storage as it goes, so nothing could
   * act on what this returned. Use {@link modifyOutputStream} to rewrite a
   * streamed reply — a middleware that implements only this one is warned about
   * when an agent it is attached to streams.
   *
   * `toolCalls` is here so a redaction pass covers the whole run record rather
   * than just the visible answer: the tool arguments and results are persisted
   * and handed to anything that grades the run, and scrubbing the reply alone
   * leaves them untouched.
   */
  /** Rewrites the finished output of a turn, after streaming has completed. */
  modifyOutput?: (
    services: SingletonServices,
    ctx: {
      text: string
      messages: AgentMessage[]
      usage: { inputTokens: number; outputTokens: number }
      toolCalls: NonNullable<AgentStep['toolCalls']>
    }
  ) =>
    | Promise<{
        text: string
        messages: AgentMessage[]
        toolCalls?: NonNullable<AgentStep['toolCalls']>
      }>
    | {
        text: string
        messages: AgentMessage[]
        toolCalls?: NonNullable<AgentStep['toolCalls']>
      }

  /** Runs before a tool executes, and may rewrite the arguments the model chose. Returning nothing leaves them as they are. */
  beforeToolCall?: (
    services: SingletonServices,
    ctx: {
      toolName: string
      toolCallId: string
      args: Record<string, unknown>
    }
  ) =>
    | Promise<{ args: Record<string, unknown> } | void>
    | { args: Record<string, unknown> }
    | void

  /** Runs once a tool has returned, and may replace its result before the model sees it. */
  afterToolCall?: (
    services: SingletonServices,
    ctx: {
      toolName: string
      toolCallId: string
      args: Record<string, unknown>
      result: unknown
      durationMs: number
    }
  ) => Promise<{ result: unknown } | void> | { result: unknown } | void

  /** Runs at the end of each model turn. For observation — it cannot change what happened. */
  afterStep?: (
    services: SingletonServices,
    ctx: {
      stepNumber: number
      text: string
      toolCalls: { toolCallId: string; toolName: string; args: unknown }[]
      toolResults: {
        toolCallId: string
        toolName: string
        result: unknown
        /** Set when the tool threw rather than returned. */
        error?: string
      }[]
      usage: { inputTokens: number; outputTokens: number }
      finishReason: string
    }
  ) => Promise<void> | void

  /** Runs when a turn throws, with the step it failed on. For logging and cleanup; it does not swallow the error. */
  onError?: (
    services: SingletonServices,
    ctx: {
      error: Error
      stepNumber: number
      messages: AgentMessage[]
    }
  ) => Promise<void> | void
}

/**
 * An agent's memory: which storage, vector store and embedder services to use, how many recent
 * messages to load, and an optional working-memory schema.
 */
export type AgentMemoryConfig = {
  storage?: string
  vector?: string
  embedder?: string
  lastMessages?: number
  workingMemory?: unknown
}

/**
 * The configuration an agent is declared with (`pikkuAgent`): model, instructions, tools,
 * sub-agents, memory, auth and middleware.
 */
export type CoreAgent<
  PikkuPermission = CorePikkuPermission<any, any>,
  PikkuMiddleware = CorePikkuMiddleware<any>,
  Scope extends string = string,
  Scorer extends string = string,
> = {
  /** Unique across the project. It is how the agent is invoked and how its runs are grouped. */
  name: string
  /** What the agent is for. Another agent choosing whether to delegate to this one reads it, so write it for that reader. */
  description: string
  /** A one-line description for listings, where the full `description` is too long. */
  summary?: string
  /** Names of error classes this may throw, so each one's registered status is used instead of a 500. */
  errors?: string[]
  /** Who the agent is. Joined with `personality` and `goal`, in that order, to form the system prompt. */
  role?: string
  /** How it should sound: tone, vocabulary, how much it says at a time. */
  personality?: string
  /** What it is for — the only one of the three that is required. */
  goal: string
  /** Use a defineModel export name. Packages without declarations accept a config alias or `provider/model`. */
  model: string
  /** How much the model is allowed to vary its answer. Lower is more repeatable, which is what a tool-driving agent usually wants. */
  temperature?: number
  /** Ownership/partitioning of this agent's threads and runs. Defaults to `'user'`. */
  sessionScope?: SessionScope
  /** Functions the model may call, given to it as tools. A `readonly` one may be called without asking first. */
  tools?: unknown[]
  /** Other agents this one may hand work to. `agentMode` decides whether it delegates or supervises. */
  agents?: unknown[]
  /** Workflows the model may start, for work too long to sit inside one agent run. */
  workflows?: unknown[]
  /** Grades finished runs on live traffic. A reference-based judge is never sampled here — live traffic has no answer key. */
  scorers?: Scorer[]
  /** `delegate` hands a sub-agent the task and takes its answer; `supervise` keeps this agent in the loop over each step. */
  agentMode?: 'delegate' | 'supervise'
  /** What the agent carries between runs, and how much of it. */
  memory?: AgentMemoryConfig
  /** How many model turns a single run may take before it is stopped. The guard against a tool loop that never converges. */
  maxSteps?: number
  /**
   * How long, in milliseconds, a run suspended for an approval or a credential
   * waits to be resumed. After that the approval cannot be claimed, and a resume
   * fails the run. Defaults to `DEFAULT_AGENT_APPROVAL_TTL_MS` (10 minutes); it
   * must be a finite number above zero, so the expiry cannot be switched off.
   */
  approvalTtlMs?: number
  /** Whether the model may answer without calling a tool (`auto`), must call one (`required`), or may not (`none`). */
  toolChoice?: 'auto' | 'required' | 'none'
  /** Per-provider settings passed through untouched, for what only one vendor offers. */
  providerOptions?: AIProviderOptions
  /** The schema of what starts a run, which is also its input type. */
  input?: unknown
  /** The schema the final answer must match, which is also its return type. Without one the agent returns free text. */
  output?: unknown
  /** Filters this agent in and out of a build — see the `tags` option on `pikku all`. It has no effect at runtime. */
  tags?: string[]
  /** Runs before each model turn, to change what that turn sees or to stop the run. This is where a step budget or a tool narrowing goes. */
  prepareStep?: (ctx: {
    stepNumber: number
    messages: AgentMessage[]
    tools: AgentToolDef[]
    toolChoice: 'auto' | 'required' | 'none'
    model: string
    stop: () => void
  }) => void | Promise<void>
  /** Wraps the whole run: auth, tracing, spend limits. */
  middleware?: PikkuMiddleware[]
  /** Wraps each message when the agent is driven over a channel. */
  channelMiddleware?: CorePikkuChannelMiddleware<any, any>[]
  /** Hooks around each step and each tool call — the place to inspect, rewrite or veto what the model is about to do. */
  agentMiddleware?: PikkuAgentMiddlewareHooks<any, any>[]
  /**
   * Whether a session is required to run this agent. As for any function, unset
   * means it is. Only an explicit `false` lets an agent run with none: an
   * anonymous caller of the generated routes, a cron, a queue worker. `scopes`
   * and `permissions` are enforced either way.
   */
  auth?: boolean
  /**
   * Reachable through the generated `/rpc/agent/:agentName` routes. Without it
   * the agent answers those routes with a 404; `rpc.agent` is unaffected.
   */
  expose?: boolean
  /**
   * Scopes the session must hold to run this agent. All of them are required
   * (AND), and they are checked before `permissions` — unlike permissions,
   * which OR together, a scope can only narrow access.
   *
   * Narrowed to the generated `ScopeId` union in a project's own
   * `#pikku/scopes`, so an undeclared scope is a compile error.
   */
  scopes?: Scope[]
  /** Checks that run before the agent starts. Grouped names OR together, so any one passing admits the caller. */
  permissions?: CorePermissionGroup<PikkuPermission>
}

/**
 * An event a streamed agent run sends: step starts, text and reasoning deltas, tool calls and
 * results, approval and credential requests, usage, errors and `done`.
 */
export type AgentStreamEvent =
  | { type: 'step-start'; stepNumber: number; agent?: string; session?: string }
  | { type: 'text-delta'; text: string; agent?: string; session?: string }
  | { type: 'reasoning-delta'; text: string; agent?: string; session?: string }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      args: unknown
      agent?: string
      session?: string
    }
  | {
      type: 'tool-result'
      toolCallId: string
      toolName: string
      result: unknown
      /**
       * The failure message, set when the tool threw rather than returned.
       * Carried explicitly because a tool may legitimately return text that
       * reads like an error, so `result` cannot be matched on to tell.
       */
      error?: string
      agent?: string
      session?: string
    }
  | {
      type: 'agent-call'
      agentName: string
      session: string
      input: unknown
    }
  | {
      type: 'agent-result'
      agentName: string
      session: string
      result: unknown
    }
  | {
      type: 'approval-request'
      toolCallId: string
      toolName: string
      args: unknown
      reason?: string
      runId: string
      agent?: string
      session?: string
    }
  | {
      type: 'credential-request'
      toolCallId: string
      toolName: string
      args: unknown
      credentialName: string
      credentialType: 'oauth2' | 'apikey'
      connectUrl?: string
      runId: string
      agent?: string
      session?: string
    }
  | {
      type: 'usage'
      tokens: { input: number; output: number }
      model: string
      agent?: string
      session?: string
    }
  | { type: 'error'; message: string; agent?: string; session?: string }
  | {
      type: 'audio-delta'
      data: string
      format: string
      /**
       * The sentence this audio says.
       *
       * Carried alongside the bytes because a client that gets talked over has
       * to tell the model what the user actually heard, and playback position
       * is the only place that is knowable. Without it a barge-in can stop the
       * sound but not report it, and the next turn is answered as though the
       * whole reply had landed.
       */
      text?: string
      agent?: string
      session?: string
    }
  | { type: 'audio-done'; agent?: string; session?: string }
  | {
      /**
       * What the user was heard to say, sent once at the start of a spoken
       * turn. Only the server knows this — the client sent audio — and a chat
       * surface needs it to show the user's own message.
       */
      type: 'transcript'
      text: string
      agent?: string
      session?: string
    }
  | {
      type: 'data'
      name: string
      data: unknown
      agent?: string
      session?: string
    }
  | {
      type: 'generative-ui'
      spec: unknown
      agent?: string
      session?: string
    }
  | {
      type: 'suspended'
      reason: 'rpc-missing'
      missingRpcs: string[]
    }
  | {
      type: 'interrupted'
      runId: string
      /** The truncated assistant text at the moment generation stopped. */
      text: string
      reason: 'speech' | 'user' | 'timeout'
      agent?: string
      session?: string
    }
  | { type: 'done' }

/** The channel a streamed agent run writes `AgentStreamEvent`s to. */
export interface AgentStreamChannel extends PikkuChannel<
  unknown,
  AgentStreamEvent
> {}

/**
 * A tool call a suspended run is waiting on: a direct tool call, a sub-agent's call surfaced to
 * the parent, or a missing credential.
 */
export type PendingApproval =
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      args: unknown
      /** When the approval stops being claimable. An approval with none recorded is treated as expired. */
      expiresAt?: Date
    }
  | {
      type: 'agent-call'
      toolCallId: string
      agentName: string
      agentRunId: string
      displayToolName: string
      displayArgs: unknown
      /** When the approval stops being claimable. An approval with none recorded is treated as expired. */
      expiresAt?: Date
    }
  | {
      type: 'credential-request'
      toolCallId: string
      toolName: string
      args: unknown
      credentialName: string
      credentialType: 'oauth2' | 'apikey'
      connectUrl?: string
      /** When the approval stops being claimable. An approval with none recorded is treated as expired. */
      expiresAt?: Date
    }

/** A run's persisted state: status, why it is suspended, its pending approvals and token usage. */
export interface AgentRunState {
  runId: string
  agentName: string
  threadId: string
  resourceId: string
  status: 'running' | 'suspended' | 'completed' | 'failed' | 'interrupted'
  errorMessage?: string
  suspendReason?: 'approval' | 'credential' | 'rpc-missing'
  missingRpcs?: string[]
  pendingApprovals?: PendingApproval[]
  usage: { inputTokens: number; outputTokens: number; model: string }
  createdAt: Date
  updatedAt: Date
}

/** A run as listed by `AgentRunService`, with usage flattened into columns. */
export interface AgentRunRow {
  runId: string
  agentName: string
  threadId: string
  resourceId: string
  status: string
  errorMessage?: string
  suspendReason?: string
  missingRpcs?: string[]
  usageInputTokens: number
  usageOutputTokens: number
  usageModel: string
  createdAt: Date
  updatedAt: Date
}

/**
 * Read and delete access to stored threads, messages and runs, for consoles and thread APIs.
 * Pass `owners` from the session (see `threadOwnerConstraint`) whenever results go back to a client.
 */
export interface AgentRunService {
  listThreads(options?: {
    agentName?: string
    resourceId?: string
    /**
     * Restrict results to threads owned by one of these session principals. A
     * thread matches when its `resourceId` is the principal itself or one of its
     * `principal:` sub-partitions, mirroring the composition
     * `resolveOwnerResourceId` writes.
     *
     * Unlike `resourceId`, which is an optional exact-match filter, this is an
     * authorization constraint: an empty array matches nothing. Callers exposing
     * threads over the wire must derive it from the session, never from input.
     */
    owners?: string[]
    limit?: number
    offset?: number
  }): Promise<AgentThread[]>
  getThread(threadId: string): Promise<AgentThread | null>
  getThreadMessages(threadId: string): Promise<AgentMessage[]>
  getThreadRuns(threadId: string): Promise<AgentRunRow[]>
  deleteThread(threadId: string): Promise<boolean>
  getDistinctAgentNames(): Promise<string[]>
}

/** Inspector-generated metadata for every agent, keyed by name, without its runtime-only fields. */
export type AgentsMeta = Record<
  string,
  Omit<
    CoreAgent,
    | 'input'
    | 'output'
    | 'tools'
    | 'agents'
    | 'workflows'
    | 'middleware'
    | 'channelMiddleware'
    | 'agentMiddleware'
    | 'permissions'
  > & {
    tools?: string[]
    agents?: string[]
    workflows?: string[]
    inputSchema: string | null
    outputSchema: string | null
    workingMemorySchema: string | null
    middleware?: MiddlewareMetadata[]
    channelMiddleware?: MiddlewareMetadata[]
    agentMiddleware?: MiddlewareMetadata[]
    permissions?: PermissionMetadata[]
    sourceFile?: string
    exportedName?: string
  }
>
