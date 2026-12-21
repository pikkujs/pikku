# @pikku/ai-vercel

Vercel AI SDK agent runner for Pikku. Backs `pikkuAgent` with any provider the
`ai` package supports.

## Install

```bash
npm install @pikku/ai-vercel ai
```

## Usage

```typescript
import { VercelAgentRunner } from '@pikku/ai-vercel'
import { openai } from '@ai-sdk/openai'

const agentRunner = new VercelAgentRunner({ openai })
```

Pass a `providerFactory` as the second argument to build providers from a
per-request API key, and `allowedAttachmentHosts` as the third to restrict where
attachments may be downloaded from.

## Optional language model accounting

Use `runner.withMetering(meter)` on a trusted host. A meter implements
`LanguageModelMeter` from `@pikku/ai-vercel`. Bind it to the authenticated
principal and selected credential for this request. A metered runner can
still use `withApiKey` in either order. Keep the shared runner unscoped.

`authorize(request)` checks the resolved model, provider, upstream model,
streaming, tools and structured output. Throw to prevent dispatch. The
returned attempt may set `maxOutputTokens` and an asynchronous
`beforeDispatch` hook for durable intent. Its `settle(evidence)` receives one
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

## Docs

https://pikku.dev/docs
