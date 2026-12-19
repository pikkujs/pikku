# Pikku AI Agent Wiring

## Contents

- Before You Start
- API Reference
- Usage Patterns
- Complete Example


## Before You Start

```bash
pikku info functions --verbose   # See existing functions that can be used as agent tools
pikku info tags --verbose        # Understand project organization
```

See `pikku-concepts` for the core mental model.

## API Reference

### `pikkuAgent(config)`

Import it from the generated agent types file — `#pikku` does not re-export it:

```typescript
import { pikkuAgent } from '#pikku/agent/pikku-agent-types.gen.js'
import { ref } from '#pikku/function'

pikkuAgent({
  name: string,                  // Unique agent identifier
  description: string,           // What the agent does (shown in agent listings)
  summary?: string,
  errors?: string[],

  // --- system prompt: three fields, joined role → personality → goal ---
  role?: string,                 // Who it is: 'You are a support engineer triaging bugs.'
  personality?: string,          // How it sounds: tone, verbosity
  goal: string,                  // REQUIRED — what it is for

  model: string,                 // an alias from `models` in pikku.config.json, e.g. 'fast' (define it there first)
  temperature?: number,
  providerOptions?: {            // passed through untouched, keyed by provider
    openai?: { reasoningEffort?: 'minimal' | ... },
  },                             // inline literals only — a computed value
                                 // cannot be read into the generated metadata
                                 // and is reported as PKU156

  // --- capabilities: all three take ref() handles, not imported values ---
  tools?: unknown[],             // ref('todos:addTodo'), ref('graph:sleep'), …
  agents?: unknown[],            // sub-agents to delegate to
  workflows?: unknown[],         // workflows callable as a tool
  agentMode?: 'delegate' | 'supervise',

  memory?: {
    storage?: string,            // Service name for persistence (e.g. 'agentStorage')
    vector?: string,             // Vector store service name
    embedder?: string,           // Embedding service name
    lastMessages?: number,       // How many messages to retain in context
    workingMemory?: ZodSchema,   // Schema for structured working memory
  },

  maxSteps?: number,             // Max tool-call rounds per invocation
  approvalTtlMs?: number,        // How long a suspended run waits for approval (default 10 min, finite > 0)
  toolChoice?: 'auto' | 'required' | 'none',
  prepareStep?: (ctx) => void,   // See "Narrowing tools per step"
  input?: ZodSchema,
  output?: ZodSchema,            // Structured output — only honoured with NO tools
  tags?: string[],

  sessionScope?: 'user' | 'org', // Who owns this agent's threads. Default 'user'
  auth?: boolean,                // Default false — see below
  scopes?: ScopeId[],            // AND gate, checked before permissions
  permissions?: PermissionGroup,

  middleware?: PikkuMiddleware[],
  channelMiddleware?: PikkuChannelMiddleware[],
  agentMiddleware?: PikkuAgentMiddlewareHooks[],
})
```

**`goal` is the required prompt field, not `instructions`** — there is no
`instructions` key. `role`/`personality`/`goal` are concatenated in that order,
and nothing validates which text lands in which, so the split is purely for
legibility: prose in the "wrong" one still reaches the model.

**Tools are `ref('domain:funcName')` handles, not imported function values.** The
inspector resolves the ref against the generated function map, which is what lets
an agent reach a function in another package (or a `graph:*` builtin) without an
import cycle.

`auth` defaults to `false` because agents are usually invoked from an
already-authenticated `pikkuFunc`. `scopes` and `permissions` are enforced either
way — see `pikku-permissions`.

### Invoking an agent

From inside a Pikku function, go through `wire.rpc.agent` — it carries the
session, credentials, and RPC depth for you:

```typescript
const result = await rpc.agent.run('todoAgent', {
  message, threadId, resourceId,     // required
  attachments?, model?, temperature?, context?,
})

await rpc.agent.stream('todoAgent', input)              // writes to the wire's channel
await rpc.agent.approve(runId, [{ toolCallId, approved }])
await rpc.agent.resume(runId, { toolCallId, approved })
await rpc.agent.interrupt(runId, 'user' | 'speech' | 'timeout')
```

`rpc.agent` is built from a factory that `@pikku/core/agent` registers when it
is imported, so the agent runtime lands only in a deployment unit that actually
holds an agent. A unit that declares one imports it through its own agent file
and needs nothing extra; a unit that reaches `rpc.agent` while holding no agent
throws `Agent runtime not available` rather than silently paying ~52 KB for a
runtime it never uses.

`context` is a string injected into the system prompt for this request only —
use it for upfront state (current org, project, deployment) so the agent stops
asking the user for identifiers it could have been handed.

`run` resolves to:

```typescript
{
  runId, threadId, text,
  object?,                              // set when the agent has an `output` schema
  steps,                                // tool calls made
  usage: { inputTokens, outputTokens },
  status?: 'completed' | 'suspended',
  pendingApprovals?: [{ toolCallId, toolName, args, reason?, runId }],
}
```

`runAgent` (import it from `#pikku/agent`, which also carries
`resolveModelAlias`) and `streamAgent` (only on `@pikku/core/agent` so far) are
the layer beneath this. Their third argument is `RunAgentParams` (`{ sessionService?,
getCredential?, anonymousOwnerResourceId? }`) — **not** `{ singletonServices }`.
Reach for them only outside a wired function; inside one, `rpc.agent` is the
supported path.

### Stream events

`rpc.agent.stream` pushes `AgentStreamEvent`s onto the channel:

```typescript
// { type: 'step-start', stepNumber }
// { type: 'text-delta' | 'reasoning-delta', text }
// { type: 'tool-call', toolCallId, toolName, args }
// { type: 'tool-result', toolCallId, toolName, result }
// { type: 'agent-call' | 'agent-result', agentName, session, input | result }
// { type: 'approval-request', toolCallId, toolName, args, reason?, runId? }
// { type: 'credential-request', toolCallId, toolName, credentialName,
//   credentialType: 'oauth2' | 'apikey', connectUrl?, runId }
// { type: 'usage', tokens: { input, output }, model }
// { type: 'transcript', text }                    // what the user was heard to say
// { type: 'audio-delta', data, format, text? } | { type: 'audio-done' }
// { type: 'data', name, data } | { type: 'generative-ui', spec }
// { type: 'suspended', reason: 'rpc-missing', missingRpcs }
// { type: 'interrupted', runId, text, reason }
// { type: 'error', message }
// { type: 'done' }
```

Every event except `agent-call`/`agent-result`/`suspended` also carries optional
`agent` and `session` fields, so a UI can attribute output to a sub-agent rather
than folding it into the parent's transcript.

## Usage Patterns

### Filtering scraped content or third-party source

Add `guardAgentMiddleware` from `@pikku/guard` to `agentMiddleware` on the agent
that reads untrusted data. Set `scrub: { format: 'html' }` for tools returning
scraped HTML; plain text and source code default to `'text'`. Use `filterTool`
and `filterMessage` to select the untrusted inputs. Add `review: { model:
'reviewer' }` to opt in to a tool-free review using the singleton runner;
otherwise the middleware only scrubs. When review is enabled, content that is
flagged or not reviewed is withheld. This is a filter, not protection: don't
relax permissions, approvals, or secret boundaries based on a reviewer verdict.

### Define an Agent

```typescript
import { pikkuAgent } from '#pikku/agent/pikku-agent-types.gen.js'
import { ref } from '#pikku/function'

export const todoAgent = pikkuAgent({
  name: 'todo-agent',
  description: 'Manages a todo list',
  goal: 'You help users manage their todos. You can list, add, complete and delete them.',
  model: 'fast',
  tools: [
    ref('todos:listTodos'),
    ref('todos:addTodo'),
    ref('todos:completeTodo'),
    ref('graph:sleep'),
  ],
  memory: { storage: 'agentStorage', lastMessages: 20 },
  maxSteps: 10,
  toolChoice: 'auto',
})
```

### Scaffold the HTTP surface

```bash
pikku enable agent
```

The next `pikku all` generates `agent.gen.ts` — run/stream/approve/resume
callers plus thread listing endpoints, with thread ownership already enforced
against the session. Don't hand-write these routes.

### Structured output

An `output` schema fills `result.object`, but **only when the agent exposes no
tools** — with a tool present the runner falls back to free text, silently. If
you need both, split the classification into its own tool-free agent.

```typescript
export const structuredAgent = pikkuAgent({
  name: 'structured-agent',
  description: 'Classifies a message and returns a structured verdict',
  goal: 'You classify the sentiment of the user message.',
  model: 'fast',
  output: z.object({ sentiment: z.string(), score: z.number() }),
})
```

### Images and files

`attachments` on the agent input is how a picture, a scan or a PDF reaches the
model. Each entry carries **either** `data` (base64, no `data:` prefix) **or**
`url`, plus a `mediaType`:

```typescript
const { object } = await rpc.agent.run('readReceipt', {
  message: 'List every line item on this receipt.',
  threadId, resourceId,
  attachments: [{ type: 'image', data: base64Jpeg, mediaType: 'image/jpeg' }],
})
```

- **`url` is downloaded server-side**, by the runner, before the model sees it —
  so a caller-supplied URL is an SSRF surface. `VercelAgentRunner`'s third
  constructor argument is a host allowlist; set it whenever an HTTP wiring
  accepts attachment URLs, or take `data` and never accept a URL at all.
- **The model has to be a vision model.** The provider prefix does not decide
  this — `openai/gpt-5-mini` reads images, a text-only id in the same family
  answers as though the attachment were not there rather than erroring.
- **Reading an image into data is the tool-free case**, so it can use `output`:
  an agent with an `output` schema and no tools resolves `result.object` as the
  typed extraction. Add one tool and you get prose back instead — see
  **Structured output** above.
- **Base64 is the request body.** A phone photo is measured in megabytes and
  goes through your function's input schema, the RPC payload and the model's
  context. Downscale on the client before uploading — the model does not read
  the pixels you paid to send.

### Narrowing tools per step

`prepareStep` runs before each step with the live tool array for that step, so
mutating it in place changes what the model is offered from there on. `stop()`
ends the loop — called before step 0 the run completes with an empty result
rather than signalling that it was short-circuited.

```typescript
prepareStep: ({ stepNumber, tools }) => {
  if (stepNumber >= 1) tools.length = 0 // withdraw tools after the first step
}
```

### Tool approval

A tool that should pause for a human sets `approvalRequired: true` (with an
optional `approvalDescription`) on the _function_, not on the agent. The run then
resolves with `status: 'suspended'` and `pendingApprovals`, and streaming emits
`approval-request`. Answer with `rpc.agent.approve(runId, approvals)`.

An approval expires `approvalTtlMs` after the run suspended (10 minutes unless
the agent sets it). Approving or resuming after that answers 410 (`GoneError`)
and fails the run with `errorMessage: 'approval expired'`; the tool never runs.
Start a new run instead. `approve` and `resume` also refuse a `toolCallId` that is
not pending on the `runId` they were given.

Authorization around tools is two-layer: an agent only sees tools its session can
reach, and the function's own `permissions` still guard the call when the model
picks one.

### Thread ownership

`resourceId` is caller-supplied but never trusted as an owner. The session's
principal (`userId`, or `orgId` when `sessionScope: 'org'`) is prefixed onto it,
so a client can sub-partition inside its own boundary and cannot read across one.
A sessionless run gets an ephemeral anonymous owner instead.

## Complete Example

```typescript
// functions/todos.functions.ts
export const listTodos = pikkuSessionlessFunc({
  description: 'List all todo items',
  func: async ({ db }, { status }) => {
    return { todos: await db.listTodos(status) }
  },
})

export const createTodo = pikkuFunc({
  description: 'Create a new todo item',
  func: async ({ db }, { text, priority, dueDate }) => {
    return await db.createTodo({ text, priority, dueDate })
  },
})

export const completeTodo = pikkuFunc({
  description: 'Mark a todo as complete',
  func: async ({ db }, { todoId }) => {
    return await db.completeTodo(todoId)
  },
})

// agents/todo-assistant.agent.ts
import { pikkuAgent } from '#pikku/agent/pikku-agent-types.gen.js'
import { ref } from '#pikku/function'

export const todoAssistant = pikkuAgent({
  name: 'todo-assistant',
  description: 'A helpful assistant that manages todos',
  role: 'You are an assistant that manages a user’s todo list.',
  personality: 'Concise. One short paragraph unless asked for detail.',
  goal: `Keep the user's todos accurate.
    - When creating todos, infer priority if not specified
    - When listing todos, summarize the results`,
  model: 'fast',
  tools: [
    ref('todos:listTodos'),
    ref('todos:createTodo'),
    ref('todos:completeTodo'),
  ],
  memory: { storage: 'agentStorage', lastMessages: 20 },
  maxSteps: 5,
  temperature: 0.7,
})

// Wire to HTTP for a chat endpoint — or skip this entirely and run
// `pikku enable agent`, which scaffolds run/stream/approve/resume for you.
wireHTTP({
  method: 'post',
  route: '/chat',
  func: pikkuFunc({
    title: 'Chat',
    func: async (_services, { message, threadId }, { session, rpc }) => {
      return await rpc.agent.run('todoAssistant', {
        message,
        threadId,
        resourceId: session.userId,
      })
    },
  }),
})
```
