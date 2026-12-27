import type { SurfaceEntryPointId, SurfaceStep } from './surface-doc.types.js'

/**
 * This file is prose, not derived data. Every other field of the surface doc is
 * computed from the generated output, because the barrel is the source of truth
 * for what a leaf exports — but which of the six steps a leaf belongs to, and
 * the sentence that says what it is for, is a judgement no parser can make.
 *
 * A leaf with no entry here fails the build rather than defaulting to something
 * bland, so a new leaf cannot ship undocumented.
 */

export type LeafEditorial = {
  step: SurfaceStep
  summary: string
  /**
   * The skill that teaches this door, or `null` where the generated page says
   * everything there is. Required so that adding a leaf forces the question
   * rather than quietly shipping a door nothing teaches.
   */
  skill: string | string[] | null
}

export type EntryPointEditorial = {
  job: string
  summary: string
}

/**
 * Keyed by leaf name — the segment after `#pikku/`. Shared by the application
 * and addon entry points, which differ in which leaves they have rather than in
 * what a leaf is for.
 */
export const LEAF_EDITORIAL: Record<string, LeafEditorial> = {
  setup: {
    step: 'create a function',
    skill: 'pikku-services',
    summary:
      'The factories a project declares exactly once — its config, its singleton services and its per-wire services — and, for an application, the server lifecycle that runs work before and after the server starts and stops. An addon declares the first three in its own flavour, handed the logger, variables and secrets the host application already built, and has no lifecycle: it does not own a server. Everything else on this page is imported by features; these are imported by bootstrap and then left alone.',
  },
  function: {
    step: 'create a function',
    skill: 'pikku-concepts',
    summary:
      'The function definers every wiring eventually points at, and the types they are written against. A function is handed services, then its input, then the wire — and the wire is where the request lives: `session`, `setSession`, `clearSession`, `http`, `channel`, `rpc`. None of those are exports, so they are not listed here; destructure them from the third argument.',
  },
  middleware: {
    step: 'enhance it',
    skill: 'pikku-middleware',
    summary:
      'Middleware is one concept regardless of what it ends up attached to, so it is one import: define it here, then register it globally, against a tag, or against an HTTP route or channel.',
  },
  error: {
    step: 'enhance it',
    skill: null,
    summary:
      'The errors your functions throw and the HTTP status each one maps to, so a thrown error is part of the contract rather than a stack trace.',
  },
  variables: {
    step: 'enhance it',
    skill: 'pikku-services',
    summary:
      'Configuration a function reads through the variables service, declared once so a deployment can be checked for what it is missing.',
  },
  caches: {
    step: 'enhance it',
    skill: 'pikku-services',
    summary:
      'Typed, namespaced caches declared with their schema and ttl, so the build can check them and the cache service reads each prefix back as its type.',
  },
  secrets: {
    step: 'enhance it',
    skill: 'pikku-services',
    summary:
      'Secrets a function can use without ever holding, declared here and resolved by the secrets service at runtime.',
  },
  db: {
    step: 'create a function',
    skill: ['pikku-kysely', 'pikku-addon'],
    summary:
      'Declares the tables a project keeps, in `db/tables.ts`: `defineTables` and the column types it takes. `pikku db generate` writes the SQL from the declaration and `pikku db migrate` applies it and regenerates the types.',
  },
  analytics: {
    step: 'enhance it',
    skill: null,
    summary:
      'The events a project can measure, declared by name so the generated ingest knows what to accept. Where they go is an AnalyticsService on singleton services; what a function records into is the analytics service on the invocation.',
  },
  utils: {
    step: 'enhance it',
    skill: null,
    summary:
      'Small helpers a function body reaches for, such as `parseJson`, which turns text or bytes into JSON or refuses with a 400.',
  },
  keypairs: {
    step: 'enhance it',
    skill: null,
    summary:
      'Asymmetric key pairs a project signs or seals with, declared by name with their algorithm, purpose, rotation and verify grace so the build can check them. The declaration never holds key material.',
  },
  credentials: {
    step: 'enhance it',
    skill: null,
    summary:
      'Third-party credentials — OAuth2 grants and API keys — declared so the runtime can acquire, refresh and inject them.',
  },
  addon: {
    step: 'enhance it',
    skill: 'pikku-addon',
    summary:
      'Installs an addon into this application, on its own or over rpc against a remote one.',
  },
  http: {
    step: 'wire it up',
    skill: 'pikku-wiring',
    summary:
      'Wires a function to an HTTP route, with the path parameters checked against the function input.',
  },
  channel: {
    step: 'wire it up',
    skill: 'pikku-wiring',
    summary:
      'Wires a function to a websocket channel, its message routes and its pub/sub topics.',
  },
  queue: {
    step: 'wire it up',
    skill: 'pikku-wiring',
    summary:
      'Wires a function as a queue worker, so a job on the queue runs the same handler an HTTP route would.',
  },
  scheduler: {
    step: 'wire it up',
    skill: 'pikku-wiring',
    summary: 'Wires a function to a cron expression to run it on a schedule.',
  },
  trigger: {
    step: 'wire it up',
    skill: 'pikku-wiring',
    summary:
      'Wires a function to an event a source emits, rather than to a caller that asks for it.',
  },
  messaging: {
    step: 'wire it up',
    skill: 'pikku-wiring',
    summary:
      'Registers outbound delivery, an inbound conversation handler or both.',
  },
  mcp: {
    step: 'wire it up',
    skill: 'pikku-wiring',
    summary:
      'Wires a function as an MCP tool, resource or prompt for a model to call.',
  },
  cli: {
    step: 'wire it up',
    skill: 'pikku-wiring',
    summary:
      'Wires a function as a command, with its flags and arguments derived from the function input.',
  },
  screens: {
    step: 'enhance it',
    skill: 'pikku-addon',
    summary:
      "An addon's definePlugin, typed against its own functions and message keys: the screens, widgets, things and arranged screens it brings to Pikku Studio.",
  },
  auth: {
    step: 'guard it',
    skill: 'pikku-auth',
    summary:
      'Who may call a function, and what the call is made with: permissions that see the request, auth gates that run before it, and the credentials a function borrows rather than holds.',
  },
  telemetry: {
    step: 'enhance it',
    skill: null,
    summary:
      'Spans: the function runner records one per call when a runtime injects a `tracer`; `NOOP_TRACER` is the default that records nothing.',
  },
  wire: {
    step: 'create a function',
    skill: null,
    summary:
      'The third argument of a function body: `rpc` and `getCredential` are always there; the rest depend on what wired the call, so `http`, `channel`, `queue` and the like are undefined elsewhere.',
  },
  plugin: {
    step: 'wire it up',
    skill: 'pikku-addon',
    summary:
      'An addon package ships its screens with `definePlugin`; a host mounts them with `wireAddon({ ui: true })`.',
  },
  content: {
    step: 'enhance it',
    skill: null,
    summary:
      "File storage, on services as `content`, not `contentService`: `async ({ content }) => ...`. It is optional on the core services type, so declare `content: ContentService` on your SingletonServices, and forward `existingServices` from `createSingletonServices` so the runtime's reaches your functions. A browser sends a file to the URL `content.getUploadURL` returns, never through a function; `pikku doc ContentService` shows the whole loop.",
  },
  graph: {
    step: 'enhance it',
    skill: 'pikku-services',
    summary:
      'Declare directed relationships with `defineGraph`. Pass the injected `graph` service and an authorized scope to `use` to connect nodes and query either direction. A graph declared `temporal: true` also keeps history: write with `{ at }` and read with `at(validAt, { knownAt })`.',
  },
  'time-series': {
    step: 'enhance it',
    skill: 'pikku-services',
    summary:
      'Declare series of number or text readings with `defineTimeSeries`. Pass the injected `timeSeries` service and an authorized scope to `use` to record, read and aggregate them.',
  },
  webhook: {
    step: 'wire it up',
    skill: null,
    summary:
      'Declares an outgoing webhook and delivers it through `TypedWebhookService`.',
  },
  email: {
    step: 'wire it up',
    skill: null,
    summary:
      'Sends mail through the `messaging.email` service. Templated emails are React components in a `packages/emails` package built with `@pikku/react-email`, rendered by the service when it sends.',
  },
  eventhub: {
    step: 'wire it up',
    skill: null,
    summary:
      'Publish to the subscribers of a topic through the `eventHub` service; a `pikkuSubscribeFunc` decides who subscribes.',
  },
  react: {
    step: 'wire it up',
    skill: 'pikku-build',
    summary:
      'Calls the backend from React screens: `createPikku` and `PikkuProvider` set it up, and these hooks reach the client. Typed data hooks are generated into the `reactQueryFile` set in pikku.config.json, not exported here: `usePikkuQuery`, `usePikkuMutation`, `usePikkuInfiniteQuery`, and `usePikkuQueryStub` and `usePikkuMutationStub` for a backend not written yet.',
  },
  scopes: {
    step: 'guard it',
    skill: 'pikku-auth',
    summary:
      'The scopes a caller can hold and the roles that grant them, gating a call outside the permission pool.',
  },
  workflow: {
    step: 'orchestrate it',
    skill: 'pikku-workflow',
    summary:
      'Composes functions into a durable workflow whose steps survive a restart and retry on their own. A trigger starts one from a function with `rpc.startWorkflow(name, input)`, which returns `{ runId }` without waiting. `workflow.approval(reason, { schema })` holds a run for a human: `workflowService.approveStep(runId, reason, decision, session)` answers it, and a no is an answer in `decision`, not a cancellation. `pikku doc WorkflowApprovalOptions` shows that, and `pikku doc WorkflowRunService` how to find the runs waiting.',
  },
  agent: {
    step: 'orchestrate it',
    skill: 'pikku-agent',
    summary:
      'Defines an AI agent, the tools it may call and the scorers that judge what it did. Use a `defineModel` export name for `model`. Packages without declarations accept config aliases and `provider/model`. Threads and messages live in the `agentStorage` service, in-flight run state in `agentRunState`, and `agentRunService` reads them back. `pikku doc agents` is the whole recipe: tools, agent, how it is reached, approval, permissions, guardrails.',
  },
  attention: {
    step: 'enhance it',
    skill: 'pikku-addon-screens',
    summary:
      "Says whether one widget of an addon's arranged screens needs a look. `pikkuAttentionFunc({ widget, every, func })` in a `*.attention.ts` file returns nothing when all is fine, or `{ score, verdict?, reason?, impact?, since? }`. An app with `scaffold.attention` runs it, on demand and from one timer when the stored run is older than `every`, and keeps the latest run per project and widget with `updatedAt`.",
  },
  check: {
    step: 'test it',
    skill: 'pikku-build',
    summary:
      'Says what has to make sense about the whole project, for `pikku validate` to run. `pikkuCheck({ title, func })` in a `*.check.ts` file is given `{ meta, files, config, logger }`, then `{ release }`, then `{ report }`. `meta` is everything `pikku all` generated, loaded once and frozen, and `meta.usersOf(id)` lists the routes, workflow steps, agents and functions that use a function. `report.error` fails the run, `report.warn` does not. What one file can answer is a lint rule instead.',
  },
  scenarios: {
    step: 'test it',
    skill: 'pikku-scenario',
    summary:
      'Drives features and scenarios against a real running server, in the vocabulary a user would use.',
  },
}

export const ENTRY_POINT_EDITORIAL: Record<
  SurfaceEntryPointId,
  EntryPointEditorial
> = {
  app: {
    job: 'build an app',
    summary:
      'This is the door you open to build a service. The CLI generates a barrel per concern into .pikku, package.json maps #pikku onto it, and everything below runs in the order you actually meet it while building — write a function, give it what it needs, decide how the world reaches it, say who may call it, compose it, then drive the whole thing in a test.',
  },
  addon: {
    job: 'build an addon',
    summary:
      'An addon declares functions and contracts; the host application decides how the world reaches them. The same barrels are generated under #pikku/addon/*, minus every wiring — an addon that called wireHTTP would be registering a route in a registry it does not own.',
  },
}

/**
 * A page for something an agent asks `pikku doc` for that is no export: a
 * config table, the generated hooks, the `rpc` on the wire. Its example is
 * written here where the template that proves the snippets has nothing to show,
 * as it has neither a React client nor a `models` table. Anything it does have
 * is named under `snippets` instead, which the doc build resolves or refuses.
 */
export type SurfaceGuide = {
  /** The first is the page's name; every name opens it. */
  names: string[]
  title: string
  points: string[]
  example?: string
  /** Regions printed in order, each opened by its step. */
  snippets?: Array<{ step: string; name: string }>
}

export const SURFACE_GUIDES: SurfaceGuide[] = [
  {
    names: ['flow', 'pikkuFlow', 'importedWorkflow', 'n8n'],
    title: 'editing a declarative flow (what `pikku import n8n` writes)',
    points: [
      "`pikku import n8n` writes `<slug>.flow.ts`, a `pikkuFlow`. It is the workflow: edit it in place, do not rewrite it as `pikkuWorkflowFunc`. `nodes` maps a node id to the function it runs: an addon function (`gmail:messageSend`, `flow:sort`; `pikku meta grep <words>` finds them, `pikku meta functions get <id>` shows the fields) or one of the project's own functions. To replace a throwing stub, put the real function name in `nodes` and delete the stub file.",
      "`config.<node>.input` is an object, or `(ref, template, $item) => ({ ... })`. `ref('trigger', 'body.email')` reads what started the workflow (an HTTP request body is under `body`); `ref('<node>')` is that node's whole output; `ref('<node>', '<field>')` one field of it (the field must exist in the node's output type); `template('Hello $0', [ref(...)])` builds a string from refs.",
      "`config.<node>.next` is a node id, a list of ids, or an object keyed by the branch outcome (`flow:branch` takes the key of the first case that matches, or its `fallback`). Two nodes that name the same `next` both feed it. `forEach` (a node id, or `(ref) => ref('<node>', 'items')`) runs a node once per element and its result is the array of results; `$item('field')` reads the current element in that node's input; `mode: 'sequential'` runs them in order. `onError` names the node to take when this one fails.",
      "`pikku meta workflows get '<name>'` prints every node with its input, and lists `missingRequiredInputs` (a required field the import could not map, e.g. a Gmail `to`) and `stubs` (nodes that still throw). Fix those in the graph file; `pikku all --tsc-summary` then checks it.",
    ],
    example: `export const ageGateWorkflow = pikkuFlow({
  name: 'Age Gate',
  nodes: {
    checkAge: 'flow:branch',
    notifyAdult: 'gmail:messageSend',
    notifyMinor: 'gmail:messageSend',
  },
  config: {
    checkAge: {
      input: (ref) => ({
        cases: [
          { key: '0', combinator: 'and' as const, conditions: [{ left: ref('trigger', 'body.age'), right: 18, type: 'number' as const, operation: 'gte' }] },
        ],
        fallback: '1',
      }),
      next: { '0': ['notifyAdult'], '1': ['notifyMinor'] },
    },
    notifyAdult: {
      input: (ref) => ({
        to: [{ email: 'team@example.com' }],
        subject: 'Welcome aboard',
        body: 'Thanks for joining.',
      }),
    },
    notifyMinor: {
      input: () => ({ to: [{ email: 'team@example.com' }], subject: 'Access denied', body: 'Not yet.' }),
    },
  },
})`,
  },
  {
    names: ['CredentialOverrides', 'CredentialOverride', 'credentialOverrides'],
    title: "wireAddon's credentialOverrides",
    points: [
      '`credentialOverrides` is optional on `wireAddon`. A build works without it: an addon keeps the credential kind its author declared. Add it only when the request says a credential is shared by the whole deployment, or personal to each user, or lives under another key.',
      "It is a record keyed by the credential NAME the addon declared (`pikku addons add <name>` prints them as `credential <name> (...)`). Each value is either a string, which renames the key this deployment holds the value under, or an object `{ name?: string; mode?: 'wire' | 'singleton' }`.",
      "`mode: 'wire'` is per user (each user connects their own account); `mode: 'singleton'` is one value for the whole deployment (a team account). `name` is the key the deployment holds it under.",
      'These are the only two fields of the object; any other key is a type error.',
    ],
    example: `wireAddon({
  name: 'slack',
  package: '@pikku/addon-slack',
  // one workspace-wide Slack credential instead of one per user
  credentialOverrides: { slack: { mode: 'singleton' } },
})`,
  },
  {
    names: ['defineTables', 'tables', 'db/tables.ts', 'requiredType'],
    title: 'declaring tables in db/tables.ts',
    points: [
      '`defineTables` is imported from `#pikku/db`, the leaf that forwards `@pikku/core/db`. `pikku meta db` says where the project keeps `db/tables.ts` and which tables it already declares.',
      'One declaration gives the SQL, the types and the column classification: each table is `{ columns }`, and a column carries its `type`, constraints and annotations (`security`, `format`, `kind`).',
      '`pikku db generate` writes the SQL, and only adds: new tables, columns and indexes. `pikku db migrate` applies it and regenerates the types, so a query on the new table type-checks only after `migrate`.',
      'A table your migrations create is declared `declareOnly: true`: typed and annotated from the declaration, with no SQL written for it.',
      'A column named like personal data or a credential (email, phone, token) warns on `migrate` until it has a `security` annotation (`pii`, `secret`). The `pikku-kysely` skill has the full rules.',
    ],
    example: `// db/tables.ts
import { defineTables } from '#pikku/db'

export const tables = defineTables({
  invoice: {
    columns: {
      invoiceId: { type: 'key', primaryKey: true },
      customerEmail: { type: 'text', required: true, security: 'pii', format: 'email' },
      paidAt: { type: 'timestamp' },
    },
  },
})
// then: pikku db generate && pikku db migrate`,
  },
  {
    names: ['agents', 'agentRecipe', 'agentWiring', 'scheduledAgent', 'tools'],
    title: 'building an agent, whole',
    points: [
      'Order: the tools, the agent, how it is reached, then `pikku all` and `pikku meta grep <agentName>` (it prints the model and the tools the build resolved; `pikku meta context` lists every agent). An agent is a `*.agent.ts` file anywhere under `srcDirectories`; its export name is what `rpc.agent.run` and `usePikkuAgent` take, and `name` is a kebab-case label.',
      "A tool is any function listed as `ref('exportName')` or by value. The model picks tools on their `description`, so give every tool one; `readonly: true` for lookups. `approvalRequired: true` on a tool pauses the run until a human approves (the default policy); do not also `expose` that tool.",
      "Pick a declared alias or, in a package without declarations, a config alias (`pikku doc models`). The prompt is `goal` (required), with optional `role` and `personality`. `memory: { storage: 'agentStorage', lastMessages: 20 }` keeps history per `threadId` and `resourceId` the caller sends.",
      "Reaching it. `expose: true` serves `POST /rpc/agent/<name>`. From your own function: `rpc.agent.run('agentExport', { message, threadId, resourceId })` answers `{ runId, result, usage }`. A cron or other sessionless caller needs `auth: false` on the agent, and the cron's function is `pikkuVoidFunc`, which runs the agent and returns nothing. `permissions` and `scopes` are enforced either way.",
      '`permissions: { name: guard }` takes a `pikkuPermission` that reads the input, or a `pikkuAuth(async (services, session) => ...)` when it reads only the session (PKU586 otherwise). Hooks for guardrails: `agentMiddleware: [pikkuAgentMiddleware({ beforeToolCall, modifyOutput })]` from `#pikku/middleware`; a hook that throws stops the call. `pikku doc pikkuAgentMiddleware` lists the hooks.',
      'A file that declares zod schemas must not also call `wireHTTP` or `wireScheduler` (PKU490): keep the functions in one file and the wirings in another.',
      "Keys the key list above does not show: `tools: [ref('fn')]`; `memory: { storage: 'agentStorage', lastMessages, workingMemory }` where `lastMessages` is the conversation and `workingMemory` (an exported zod schema) is what the agent remembers about a person across conversations; `agents: [importedAgent]` with `agentMode: 'delegate'` for a sub-agent (the imported value, not `ref()`); `output` (an exported schema, honoured only on an agent without tools; callers read `reply.result`); `input`; `workflows`; `toolChoice`.",
      "A tool that changes things carries `approvalRequired: true` and `approvalDescription: pikkuApprovalDescription(async (services, input) => 'sentence the approver sees')` (from `#pikku/function`); a lookup does not. The run answers `status: 'suspended'` with `pendingApprovals`; `rpc.agent.approve` resumes it. There is no expiry or approver option on an agent tool: who may confirm is a `permissions` rule.",
      'Guardrails are `agentMiddleware: [pikkuAgentMiddleware({ modifyInput, beforeToolCall, afterToolCall, modifyOutput })]` (`pikku doc pikkuAgentMiddleware`): input guard = `modifyInput` (throw to refuse), veto a call = `beforeToolCall` that throws, redact = `modifyOutput`, audit = `afterToolCall`. Define it with the hook that matches the job and attach it to the agent. `maxSteps` and `temperature` bound a tool loop.',
    ],
    example: `// src/functions/tickets.function.ts
export const lookupTicket = pikkuFunc({ description: 'Finds a ticket by id.', readonly: true, input: LookupTicketInput, output: LookupTicketOutput, func: async ({ kysely }, { ticketId }) => { /* ... */ } })

// src/agents/triage.agent.ts
import { pikkuAgent } from '#pikku/agent'
import { ref } from '#pikku/function'
export const supportTriage = pikkuAgent({
  name: 'support-triage',
  description: 'Triages support tickets.',
  goal: 'Look the ticket up with a tool, then say how urgent it is.',
  model: 'fast',
  tools: [ref('lookupTicket')],
  memory: { storage: 'agentStorage', lastMessages: 20 },
  expose: true,
})

// src/wirings/digest.wiring.ts  (the cron runs a void function that calls the agent)
wireScheduler({ name: 'morningDigest', schedule: '0 7 * * *', func: runDigest })

// facets, each on the agent (memory, sub-agent, guardrail, access, limits) or on a tool (approval)
export const GuestPrefs = z.object({ diet: z.string().optional() })
export const concierge = pikkuAgent({
  // name, description, goal, model as above
  tools: [ref('chargeCard')],
  agents: [replyWriter], agentMode: 'delegate', // imported agent value
  memory: { storage: 'agentStorage', lastMessages: 10, workingMemory: GuestPrefs },
  agentMiddleware: [supportGuard], // pikkuAgentMiddleware({ modifyInput, beforeToolCall, afterToolCall, modifyOutput }) from #pikku/middleware
  permissions: { manager: isManager }, maxSteps: 6, temperature: 0.2,
})
export const chargeCard = pikkuFunc({
  description: 'Charges the card for an order.',
  approvalRequired: true,
  approvalDescription: pikkuApprovalDescription(async (_s, { orderId, amount }: { orderId: string; amount: number }) => \`Charge \${amount} on order \${orderId}\`),
  input: ChargeInput, output: ChargeOutput,
  func: async (_s, { orderId, amount }) => ({ charged: true }),
})
// guardrail hooks: modifyInput refuses (throw), beforeToolCall vetoes (throw), modifyOutput rewrites text, afterToolCall audits
// an agent with an \`output\` schema has no tools; its caller reads reply.result as that shape`,
  },
  {
    names: ['imports', 'import', '#pikku', '#pikku/*'],
    title: 'where an import comes from',
    points: [
      '`#pikku/<door>` is a package.json `imports` entry, not a tsconfig path. It resolves to code generated into `.pikku`, so run `pikku all` when one is missing. Import from the door, never from a `.gen` file or `@pikku/core`. The header of `pikku doc <export>` names the door.',
    ],
    example: `import { pikkuFunc, ref } from '#pikku/function'
import { NotFoundError } from '#pikku/error'
import { pikkuPermission } from '#pikku/auth'
import { pikkuAgent } from '#pikku/agent'`,
  },
  {
    names: [
      'rpc',
      'RPCService',
      'rpc.invoke',
      'rpc.startWorkflow',
      'rpc.agent',
    ],
    title: 'calling functions, workflows and agents from a function',
    points: [
      '`rpc` is on the third argument of `func`, beside `session`. Names are export names and are type-checked. A function does not need `expose` to be called this way.',
      "`rpc.agent.run` also takes `attachments`, `temperature` and `context`. Only packages without model declarations allow a `model` override. It answers `status: 'suspended'` with `pendingApprovals` when a tool needs approval; `rpc.agent.approve` carries on and answers the same shape.",
    ],
    example: `func: async (_services, { itemId }, { session, rpc }) => {
  const item = await rpc.invoke('getItem', { itemId })
  const { runId } = await rpc.startWorkflow('refundWorkflow', input)
  const reply = await rpc.agent.run('shopAssistant', {
    message: 'Find a USB hub',
    threadId,
    resourceId: session.userId,
  })
  // reply: { runId, result, usage, status?, pendingApprovals? }
  await rpc.agent.approve(reply.runId, [{ toolCallId, approved: true }], 'shopAssistant')
}`,
  },
  {
    names: ['models', 'model', 'PIKKU_MODEL_ALIASES'],
    title: 'what `model` accepts on an agent',
    points: [
      'Export a literal `defineModel` from `#pikku/agent`. Run `pikku all` to generate `ModelAlias`. Every agent in that package uses an export name. Display names and descriptions can change independently.',
      'Declare `tools` for tools, workflows or sub-agents, `json_schema` for structured output and `stream` for streaming. The host supplies `agentModelResolver`. Pikku checks the selected target on run and resume and rejects per-run model overrides.',
      'Without declarations, use `provider/model` or an alias from the `models` table in pikku.config.json. `PIKKU_MODEL_ALIASES=fast:openai/gpt-5-mini` overrides that table at runtime.',
    ],
    example: `import { defineModel, pikkuAgent } from '#pikku/agent'

export const fast = defineModel({
  name: 'Fast',
  description: 'Short answers',
  capabilities: ['stream'],
})

export const assistant = pikkuAgent({
  name: 'Assistant',
  description: 'Help customers',
  goal: 'Answer questions',
  model: 'fast',
})`,
  },
  {
    names: [
      'hooks',
      'react-query',
      'usePikkuQuery',
      'usePikkuMutation',
      'usePikkuInfiniteQuery',
      'useStartWorkflow',
      'useRunWorkflow',
      'useWorkflowStatus',
      'useSession',
      'usePikkuAgent',
      'PikkuProvider',
      'createPikku',
    ],
    title: 'calling functions from React',
    points: [
      '`usePikkuQuery`, `usePikkuMutation`, `usePikkuInfiniteQuery`, `useStartWorkflow`, `useRunWorkflow`, `useWorkflowStatus` and `useSession` are generated: import them from the file `clientFiles.reactQueryFile` in pikku.config.json names, not from `@pikku/react`. Names are the export names of exposed functions, and inputs and outputs are typed.',
      'Query keys are `[name, data]`, so `invalidateQueries({ queryKey: [name] })` refreshes every call of a function. `usePikkuInfiniteQuery` takes a function whose output has `nextCursor` and supplies `cursor` itself.',
      '`usePikkuAgent(name)`, `PikkuProvider` and `createPikku` come from `@pikku/react`. Every hook needs the provider at the root.',
    ],
    example: `// PikkuFetch and PikkuRPC are the classes clientFiles generates
const pikku = createPikku(PikkuFetch, PikkuRPC, { serverUrl: '/api' })
<PikkuProvider pikku={pikku}>...</PikkuProvider>

const item = usePikkuQuery('getItem', { itemId })
const pages = usePikkuInfiniteQuery('listItemRows', { limit: 20 })
const rows = pages.data?.pages.flatMap((page) => page.rows)
const add = usePikkuMutation('addToBasket', {
  onSuccess: () => queryClient.invalidateQueries({ queryKey: ['getBasket'] }),
})
add.mutate({ itemId, quantity: 1 })

const agent = usePikkuAgent('shopAssistant')
const reply = await agent.run({ message, threadId, resourceId })
await agent.approve({ runId, approvals: [{ toolCallId, approved: true }] })`,
  },
  {
    names: [
      'content',
      'upload',
      'uploadFile',
      'getUploadURL',
      'getDownloadURL',
      'listFilesByPrefix',
    ],
    title: 'files: one whole upload, worked through',
    points: [
      'The service is `content` on `services`. Adapt the steps below: a function signs the upload, the browser sends the file, a function saves the key, and a function signs each read. `getUploadURL` answers `{ uploadUrl, fileKey, uploadHeaders?, uploadMethod? }`, and `getDownloadURL` takes `{ bucket, key, visibility?, expiresInSeconds? }`.',
    ],
    snippets: [
      { step: 'the key, built on the server', name: 'contentFileKey' },
      { step: 'the permissions', name: 'contentPermissions' },
      { step: 'sign the upload', name: 'contentUploadUrl' },
      { step: 'save the key', name: 'contentSaveKey' },
      { step: 'sign a read', name: 'contentDownloadUrl' },
      { step: 'the routes', name: 'httpUpload' },
      { step: 'the browser', name: 'contentBrowserUpload' },
    ],
  },
  {
    names: [
      'threads',
      'getAgentThreads',
      'getAgentThreadMessages',
      'getAgentThreadRuns',
      'deleteAgentThread',
      'listThreads',
      'AgentThread',
    ],
    title: "reading an agent's conversations",
    points: [
      '`scaffold.agent` in pikku.config.json generates these as exposed functions, so a client calls them like any other. It also generates the routes `/rpc/agent/:agentName`, with `/stream`, `/approve` and `/resume`.',
      'A thread is `{ id, resourceId, title?, metadata?, createdAt, updatedAt }`, and `resourceId` is its owner. The three that take a `threadId` check the owner against the session.',
    ],
    example: `getAgentThreads({ agentName?, resourceId?, limit?, offset? })
getAgentThreadMessages({ threadId })
getAgentThreadRuns({ threadId })
deleteAgentThread({ threadId })  // { deleted }`,
  },
]
