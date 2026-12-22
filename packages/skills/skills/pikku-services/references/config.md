# Pikku Config, Secrets & OAuth2

## Contents

- [Before You Start](#before-you-start)
- [Secrets & Variables](#secrets-variables)
- [Credentials](#credentials)

## Before You Start

```bash
pikku info functions --verbose   # See existing functions and their versions
pikku info tags --verbose        # Understand project organization
```

See `pikku-concepts` for the core mental model.

## Secrets & Variables

### `defineSecret(config)`

Declare a secret with a Zod schema for type-safe access:

```typescript
defineSecret({
  name: string, // Secret identifier
  schema: ZodSchema, // Shape and validation
})
```

### `defineVariable(config)`

Declare a variable (non-sensitive config) with a Zod schema:

```typescript
defineVariable({
  name: string,
  schema: ZodSchema,
})
```

### Accessing Secrets

`secrets` is **not available inside functions, AI agents, workflows, permissions
or any wire** — it is removed from their services type and throws at runtime if
reached through a cast. Read it where you wire the app and hand the value to a
service:

`getSecret` returns a `SecretValue<T>`, not the bare value. It is nominal — not
assignable to `string`, so every concretely-typed sink rejects it — it serializes
to `[secret]` in logs and audits, and coercing it to a string (a template
literal, a concatenation) throws `SecretCoercionError`, because that is always a
leak. `.reveal()` is the one way out, which makes every disclosure deliberate and
greppable. Call it at the point the value reaches the thing that needs it:

```typescript
// services.ts — allowed
import { requiredSingletonServices } from '#pikku/pikku-services.gen.js'
import type { StripeService } from './services/stripe.js'

export const createSingletonServices = pikkuServices(async (config, { secrets }) => {
  let stripe: StripeService | undefined
  if (requiredSingletonServices.stripe) {
    const { StripeService } = await import('./services/stripe.js')
    stripe = new StripeService((await secrets.getSecret('STRIPE_CONFIG')).reveal())
  }
  return { config, stripe }
})

// functions/*.ts — ask the service, never the secret store
export const charge = pikkuFunc({
  func: async ({ stripe }, data) => stripe.charge(data.amount),
})
```

Allowed: `pikkuServices`, `pikkuWireServices`, addon service factories,
middleware. Everywhere else, the service you constructed is the interface.

### Accessing Variables in Functions

```typescript
// Variables — plain-text configuration
const flags = await services.variables.get('FEATURE_FLAGS')

// Simple string access
const region = await services.variables.get('REGION')
```

### Local Development Services

Every runtime passes `variables` (a `LocalVariablesService` over
`process.env` when the host has none) and `secrets` (a `LocalSecretService`
over those variables), so `pikkuServices` builds neither; doing so is PKU726.

```typescript
import { requiredSingletonServices } from '#pikku/pikku-services.gen.js'
import type { BillingClient } from './services/billing.js'

export const createSingletonServices = pikkuServices(async (config, { secrets }) => {
  let billing: BillingClient | undefined
  if (requiredSingletonServices.billing) {
    const { BillingClient } = await import('./services/billing.js')
    billing = new BillingClient((await secrets.getSecret('BILLING_KEY')).reveal())
  }
  return { config, billing }
})
```

### Usage Patterns

```typescript
// Declare secrets with typed schemas
defineSecret({
  name: 'STRIPE_CONFIG',
  schema: z.object({
    apiKey: z.string().startsWith('sk_'),
    webhookSecret: z.string(),
  }),
})

// Inside the requiredSingletonServices.stripe branch in services.ts
const config = (await secrets.getSecret('STRIPE_CONFIG')).reveal()
// config.apiKey       → string (autocompleted)
// config.webhookSecret → string (autocompleted)

const FeatureFlags = z.object({
  darkMode: z.boolean(),
  maxUploadMB: z.number().default(10),
})
defineVariable({ name: 'FEATURE_FLAGS', schema: FeatureFlags })

// Parse the stored value to validate it and apply defaults.
const flags = FeatureFlags.parse(await variables.get('FEATURE_FLAGS'))
// flags.darkMode    → boolean
// flags.maxUploadMB → number
```

## Credentials

### `defineCredential(config)`

```typescript
defineCredential({
  name: string,                  // Credential identifier
  displayName: string,           // Human-readable name
  type: 'wire' | 'singleton',    // Per-user ('wire') or platform-level ('singleton')
  schema: ZodSchema,             // Shape of the stored credential
  oauth2?: {                     // Omit entirely for a plain API key
    appCredentialSecretId: string, // Secret holding { clientId, clientSecret }
    tokenSecretId: string,         // Secret for token storage (auto-refreshed)
    authorizationUrl: string,      // OAuth2 authorization endpoint
    tokenUrl: string,              // OAuth2 token endpoint
    scopes: string[],              // Required OAuth2 scopes
  },
})
```

### Usage

````typescript
// Per-user API key — no oauth2 block
defineCredential({
  name: 'stripe',
  displayName: 'Stripe API Key',
  type: 'wire',
  schema: z.object({ apiKey: z.string() }),
})

// Platform-level OAuth (singleton)
defineCredential({
  name: 'slack',
  displayName: 'Slack',
  type: 'singleton',
  schema: z.object({ accessToken: z.string(), refreshToken: z.string() }),
  oauth2: {
    appCredentialSecretId: 'SLACK_OAUTH_APP',
    tokenSecretId: 'SLACK_OAUTH_TOKENS',
    authorizationUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    scopes: ['chat:write', 'channels:read'],
  },
})

### Reading a Credential

A declared credential is resolved per invocation through `wire.getCredential(name)`,
so the natural place to read it is a wire service factory: build the client there
once and let functions ask the client, the same way they ask a service for a
secret-derived value. Tokens refresh automatically, so what arrives is already
valid.

```typescript
export const createWireServices = pikkuWireServices(async (_services, wire) => {
  const cred = await wire.getCredential?.<{ accessToken: string }>('slack')
  if (!cred?.accessToken) {
    // Tells the caller which credential to connect, and where.
    throw new MissingCredentialError('slack', 'oauth2', '/credentials/slack/connect')
  }
  return { slack: new SlackClient(cred.accessToken) }
})

// functions/*.ts — ask the client, never the credential store
export const postMessage = pikkuFunc({
  func: async ({ slack }, { channel, text }) => slack.postMessage(channel, text),
})
````

A `wire` credential resolves per user, so an unconnected user hits
`MissingCredentialError` rather than silently acting as someone else; a
`singleton` credential is platform-level and identical for every caller.

## Key Rule

**Never use `process.env` inside Pikku functions.** Read non-sensitive settings through `variables`. For credentials, construct a client in the service factory and use that client inside functions.

```typescript
import { requiredSingletonServices } from '#pikku/pikku-services.gen.js'
import type { ApiClient } from './services/api.js'

export const createSingletonServices = pikkuServices(async (config, { secrets }) => {
  let api: ApiClient | undefined
  if (requiredSingletonServices.api) {
    const { ApiClient } = await import('./services/api.js')
    api = new ApiClient((await secrets.getSecret('API_KEY')).reveal())
  }
  return { config, api }
})

export const getAvailability = pikkuFunc({
  func: async ({ api, variables }) =>
    api.availability(await variables.get('REGION')),
})
```

See `references/services.md` for service registration.

### Validation profile

The default profile is `app`. Keep it for projects deployed as hosted apps. A workspace member with `"main": true` belongs to the root project. An addon with an `addon` configuration gets its own addon checks.

For infrastructure that hosts other projects or a standalone backend that supplies its own services, put this in that project's root `pikku.config.json`.

```json
{
  "validate": { "profile": "platform" }
}
```

This profile uses the main package or the standalone root. It does not require the hosted admin addon, agent, RPC or workflow scaffolds, Cloudflare runtime packages, app styles or the hosted oxlint preset. Oxlint still runs. Shared checks cover dependencies, typed imports, database history, auth, translations and generated files. A validation run with a deployment target applies hosted conventions.

### Lint rules

`pikku.config.json` can set the severity of individual checks:

```json
{
  "lint": {
    "servicesNotDestructured": "error",
    "wiresNotDestructured": "error",
    "functionDynamicImport": "warn",
    "enforceContentService": "error",
    "enforceVariablesService": "error",
    "enforceSupervisor": "error",
    "enforceCliCommands": "error",
    "strict": false,
    "customServerBootstrap": "warn",
    "coreImport": "error",
    "timers": "error"
  }
}
```

The four `enforce*` keys are enforced by the linter `pikku validate` runs, from the app's `.oxlintrc.json`. On Bun 1.5 or newer that is the built-in `bun lint`, so nothing is installed; on Node it is the app's own `oxlint` and `oxlint-tsgolint`, which validate then requires. All default to `"error"`; `pikku enable oxlint` writes the rules.

- `enforceContentService`: `no-restricted-imports` on `fs`, `node:fs`, `fs/promises`, `node:fs/promises`, `fs-extra`, `graceful-fs`, plus `typescript/no-require-imports`. Use the `content` service, which is keyed, project-scoped, and signs reads and writes.
- `enforceVariablesService`: `no-restricted-properties` on `process.env` and on `process` of `globalThis`, `global` and `self` (this catches `{ ...process.env }`, `const { env } = process` and `globalThis.process.env`, also through `global` and `self`; `node/no-process-env` no longer satisfies it). Use the `variables` service for non-secret values and the `secrets` service for secrets.
- `enforceSupervisor`: `no-restricted-imports` on `child_process`, `node:child_process`, `execa`, `cross-spawn`, `shelljs` (type-only imports stay allowed), and `no-restricted-properties` on `Bun.spawn`, `Bun.spawnSync`, `Bun.$` and `Bun` of `globalThis`, `global` and `self`. Use the Supervisor.
- `enforceCliCommands`: `no-restricted-properties` on `process.argv`, `Bun.argv`, `Deno.args` and `process`, `Bun` and `Deno` of `globalThis`, `global` and `self`, and `no-restricted-imports` on `commander`, `yargs`, `minimist` and `parseArgs` from `node:util`. Expose a `pikku` CLI command.

These rules apply to apps and addons, not to library packages; a library or tool package sets a key it cannot meet to `"off"`. They share `no-restricted-imports` and `no-restricted-properties`, so the config holds one value of each with every entry. The `overrides` entry `pikku enable oxlint` writes turns the rules off for `**/start.ts`, `**/server.ts`, `**/bin/**`, `**/scripts/**`, `**/artifacts/**` and `*.test.*` / `*.spec.*`. Exempt one line with `// oxlint-disable-next-line <rule> -- reason`, which works in `.ts` and `.tsx`, or set a key to `"warn"` or `"off"` for the whole project, for example in a CLI tool that legitimately reads the developer's project files or starts processes.

Whatever the `lint` keys say, `pikku validate` always requires these oxlint rules at `"error"`, with no `overrides` entry lowering them (tests included): `typescript/no-misused-promises`, `typescript/no-floating-promises` (type-aware), `no-empty`, `typescript/ban-ts-comment` (no `@ts-ignore` / `@ts-nocheck`; `@ts-expect-error` only with a reason), `typescript/no-explicit-any` and `unicorn/no-abusive-eslint-disable` (no `eslint-disable` / `oxlint-disable` that names no rule). Options that keep a rule on while letting its case through are refused: `checksConditionals: false`, `allowEmptyCatch: true`, `ts-ignore` / `ts-nocheck` other than `true`, `ts-expect-error: false`, `ignoreRestArgs: true`. A config that sets `plugins` must list `typescript` and `unicorn`. `pikku enable oxlint` writes all of it. Generated output (`*.gen.ts`, `.pikku/`, the scaffold directory) is not linted. Replace an `any` with the real type, a generic or `unknown` narrowed where it is read, not with `as never` or a disable comment.

`strict` (default `false`) opts in to the strict oxlint preset. `pikku enable oxlint --strict` merges it into `.oxlintrc.json` and sets `"lint": { "strict": true }`; while that is set, `pikku validate` reports `oxlint-strict` when the resolved config lacks a preset rule at its level or the `typescript`, `unicorn` or `import` plugin. Built-in oxlint 1.88 rules only:

- `error`: `typescript/no-floating-promises`, `typescript/no-misused-promises`, `typescript/await-thenable`, `typescript/only-throw-error`, `eqeqeq`, `no-new-func`, `no-throw-literal`, `prefer-promise-reject-errors`, `typescript/ban-ts-comment`, `typescript/no-explicit-any`, `typescript/consistent-type-imports`, `import/no-cycle`, `unicorn/no-process-exit`.
- `warn`: `no-await-in-loop`, `typescript/no-unsafe-type-assertion`, `typescript/no-non-null-assertion`, `no-console` (use the `logger` service), `typescript/switch-exhaustiveness-check`, `no-shadow`.
- `off`, because they conflict with Pikku: `require-await` (a Pikku function is `async` by contract), `import/no-default-export`, `oxc/no-barrel-file`, `no-param-reassign`, `import/no-unassigned-import` (generated side-effect imports). Pedantic style rules are not enabled.

Two `overrides` entries ship with it: `no-await-in-loop` is off in `**/*.workflow.ts`, because `for...of` with `workflow.do` is the workflow DSL's durable sequential fanout; and `typescript/no-floating-promises` is off in `**/*.assert.ts`, `**/*.verify.ts`, `*.test.*` and `*.spec.*`, where `describe` / `test` / `it` return promises nobody awaits (the one override of a required rule that validate accepts, and only with `strict`). Elsewhere `no-await-in-loop` stays a warning: run independent work with `mapConcurrent(items, fn, { concurrency })` from `@pikku/core/utils`, or keep the sequence and say why with `// oxlint-disable-next-line no-await-in-loop -- reason`. A `pikkuWorkflowFunc` in a `*.functions.ts` file is not covered by the glob and takes the inline comment. Never use `mapConcurrent` inside a `pikkuWorkflowFunc` body: steps must go through `workflow.do`, so use `for...of` or `Promise.all(items.map(...))` with `workflow.do` there.

`customServerBootstrap` is the one evaluated by `pikku validate` rather than codegen: it warns when the root `start`/`dev` script boots a server without `pikku dev` / `pikku serve` and no runtime adapter is installed. Also check launch scripts inside workspace packages. A clean validation result does not cover every host.

`timers` is evaluated by `pikku validate` too (PKU731, `error` by default): it reports `setTimeout` and `setInterval` calls (also `globalThis.` and `window.` forms) and `node:timers` / `timers/promises` imports in app source, because a serverless function stops after the event that woke it and the timer never fires. It checks the files the inspector reads (the config's `ignoreFiles` applies); tests and `.tsx` are skipped, a frontend is not exempt. Use a queue or `workflow.sleep` for a delay and a scheduled task for an interval; a short delay awaited inside one request can keep a `// pikku-allow-timer: <reason>` comment (the reason is required). A timer inside a function config that declares `deploy: 'server'` is not reported. Set `"timers": "off"` (or `"warn"`) for a Node-only app.

## Complete Example

```typescript
// schemas/config.ts
defineSecret({
  name: 'DATABASE_CONFIG',
  schema: z.object({
    connectionString: z.string().url(),
    maxPoolSize: z.number().default(10),
  }),
})

defineVariable({
  name: 'APP_CONFIG',
  schema: z.object({
    appName: z.string(),
    maxUploadSizeMB: z.number().default(10),
    maintenanceMode: z.boolean().default(false),
  }),
})

defineCredential({
  name: 'githubOAuth',
  displayName: 'GitHub OAuth',
  type: 'wire',
  schema: z.object({ accessToken: z.string(), refreshToken: z.string() }),
  oauth2: {
    appCredentialSecretId: 'GITHUB_OAUTH_APP',
    tokenSecretId: 'GITHUB_OAUTH_TOKENS',
    authorizationUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['read:user', 'repo'],
  },
})

// functions/admin.functions.ts
export const getAppStatus = pikkuSessionlessFunc({
  title: 'Get App Status',
  func: async ({ variables }) => {
    const appConfig = await variables.getVariableJSON('APP_CONFIG')
    return {
      appName: appConfig.appName,
      maintenanceMode: appConfig.maintenanceMode,
    }
  },
})
```
