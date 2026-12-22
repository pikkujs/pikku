# Pikku AI Vercel (Agent Runner)

## Installation

```bash
yarn add @pikku/ai-vercel ai @ai-sdk/openai  # or any AI SDK provider
```

## API Reference

### `VercelAgentRunner`

```typescript
import { VercelAgentRunner } from '@pikku/ai-vercel'

const runner = new VercelAgentRunner(
  providers: Record<string, any>,                    // provider name → AI SDK provider
  providerFactory?: (apiKey: string) => Record<string, any>,
  allowedAttachmentHosts?: string[]
)
```

**Methods:**

- `stream(params: AgentRunnerParams, channel: AgentStreamChannel): Promise<AgentStepResult>` — Stream AI responses with tool calls
- `run(params: AgentRunnerParams): Promise<AgentStepResult>` — Execute a single AI step (non-streaming). Its `object` is `unknown` and unchecked: the runner has no agent, so there is no declared `output` to validate it against
- `transcribe({ model, audio, … })` / `generateSpeech({ model, text, voice, … })` — what `voiceInput`/`voiceOutput` call; see the voice reference
- `generateImage`, `embed`, `embedMany`, `rerank` — the remaining AI SDK surfaces
- `withApiKey(apiKey)` — returns a **new** runner built from `providerFactory`; returns `this` unchanged when no factory was supplied or the key is blank. This is the per-user-credential path

### Optional language model accounting

Use `runner.withMetering(meter)` on a trusted host. A meter implements
`LanguageModelMeter` from `@pikku/ai-vercel`. Bind it to the authenticated
principal and selected credential for this request. A metered runner can
still use `withApiKey` in either order. Keep the shared runner unscoped.

For native accounting install `@pikku/addon-ai`, run `pikku enable ai`
and `pikku all`, then generate and apply the host migration. Return
`...createAIServices(db, installation)` in the singleton factory. Authenticate
each request and use `runner.withMetering(languageModelMeter(account))`.
Keep the existing `models` aliases. Enable a route only after checking its
resolved model, provider identity, capability and active price.

`scaffold.ai` is private by default. Opt into `http`, `rpc`, `mcp` or `cli`
reads as required. A remote consumer uses `{ remote: true }` and the
`PIKKU_AI_URL` variable and `PIKKU_AI_TOKEN` secret. Use the existing
remote client for a managed route and let that host account for it once.

`authorize(request)` checks the resolved model, provider, upstream model,
streaming, tools and structured output. Throw to prevent dispatch. The
returned attempt may set `maxOutputTokens` and an asynchronous
`beforeDispatch` hook for durable intent. Supply `timeoutMs` for a provider
deadline. For a strict reservation, the optional trusted local `measureInput`
callback sees the final prompt, tool schemas, tool choice and response format.
Return an upper bound covering the entire provider request, including framing.
The dispatch hook receives only that count. Never log the input. Its `settle(evidence)` receives one
terminal outcome and can return a committed `{ costMicros }` in USD. Failed
and cancelled attempts can carry billable usage. Reconcile ambiguous outcomes
before releasing funds. Avoid retrying a failed settlement by repeating the
model call.

Only V4 language models support this hook. Install `@cfworker/json-schema`
for metered tools. The runner validates calls before the SDK executes them.
It disables SDK retries and accepts only `reasoningEffort` in metered vendor
options. Use a provider with its own retries disabled. Keep other modalities
on separately authorized routes. A compatible endpoint must supply final
stream usage. Set `includeUsage: true` when constructing its provider.

### Model strings are `provider/model`

Slash, not colon: `'openai/gpt-5-mini'`, `'deepinfra/hexgrad/Kokoro-82M'`,
`'ollama/qwen2.5:7b'`. Only the **first** slash splits, so the model name may
contain its own. An unqualified name resolves through the host model aliases or
`PIKKU_MODEL_ALIASES`. Unknown aliases throw.

### The `'*'` catch-all

`providers['*']` resolves any provider name with no exact entry, and exact
entries win — which makes "everything through the gateway except this one"
expressible as `{ deepinfra: direct, '*': gateway }`. Point it only at something
that genuinely accepts arbitrary model names (a gateway, or a scripted test
provider); aimed at a single vendor, an `anthropic/...` string silently reaching
OpenAI is a bug, not a fallback.

`providers` is public and mutable so a host's platform services can swap in
gateway-routed providers after construction.

## Usage Patterns

### Basic Setup

```typescript
import { VercelAgentRunner } from '@pikku/ai-vercel'
import { createOpenAI } from '@ai-sdk/openai'
import { createAnthropic } from '@ai-sdk/anthropic'

const createSingletonServices = pikkuServices(async (config, { secrets }) => {
  const providers: Record<string, any> = {}
  if (await secrets.hasSecret('OPENAI_API_KEY')) {
    providers.openai = createOpenAI({
      apiKey: (await secrets.getSecret('OPENAI_API_KEY')).reveal(),
    })
  }
  return { config, agentRunner: new VercelAgentRunner(providers) }
})
```

The service key is **`agentRunner`** — that is the name the agent wiring looks
up. Registering it as `aiRunner` leaves every agent unable to call a model.

### With an agent

```typescript
import { pikkuAgent } from '#pikku/agent/pikku-agent-types.gen.js'

export const assistant = pikkuAgent({
  name: 'assistant',
  description: 'Answers questions',
  goal: 'You are a helpful assistant.',
  model: 'openai/gpt-5-mini',
})
```

There is no `wireAgent` — agents are declared with `pikkuAgent` from the
generated agent types. The full config is in the agents reference.

### Testing without a real provider

Replacing the _provider_ rather than the runner keeps every code path under test
real — tool loop, streaming, memory, approvals — and only scripts the replies.
Sealing it with `'*'` means no model string, including ones added later, can
reach a live endpoint:

```typescript
new VercelAgentRunner({ '*': createMockLlmProvider() })
```

### Recovering an interrupted metered call

Schedule `sweepExpired` on the accounting host. Missing evidence after
dispatch keeps the attempt unresolved and preserves the hold. A later
receipt goes to `reconcileAttempt` with a stable report line reference,
expected revision and reason. Never re-run inference to obtain missing
usage. Fresh evidence can settle an unresolved attempt or adjust a settled
one. Honor the provider request identity and the price pinned at admission.

### Calling a standalone Pikku gateway

Keep the existing runner and point its OpenAI provider at the gateway's
`/v1` base URL with a scoped inference key. Select the Chat or Responses
adapter according to the alias capabilities. The gateway owns admission
and settlement for that call. Leave the client-side meter off and disable
automatic retries. A 409 receipt identifies the previous attempt without
reconstructing its output. Never send an operator key to the inference
listener or rely on message metadata for billing identity.

Use a separate tenant-scoped credential for the optional management RPC
listener. Keep provisioning and writer transfer local. To move authority,
drain active requests and delivery leases, take a writer checkpoint, and
transfer to a fresh writer ID on the same database. Verify the feed cursor,
pending publications and held amounts before allowing traffic. Roll back
with another fresh ID so a stale replica cannot start writing again.
