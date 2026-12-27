# Declaring agent models

Use `defineModel` when the host chooses which model to run. The first declaration opts every agent in the package into using declared aliases. Add the declarations and a host resolver together.

```ts
import { defineModel, pikkuAgent } from '#pikku/agent'

export const reasoning = defineModel({
  name: 'Reasoning',
  description: 'Plan multi-step answers.',
  capabilities: ['stream'],
})

export const assistant = pikkuAgent({
  name: 'Assistant',
  description: 'Answer customer questions.',
  goal: 'Help the customer plan their order.',
  model: 'reasoning',
})
```

Run `pikku all` after adding or renaming an export. Import `type ModelAlias` from `#pikku/agent` for the same string union used by `pikkuAgent`. The export name identifies the alias. Editing `name` or `description` updates the metadata without changing the binding key. The inspector exposes declarations in `state.agents.models`. The generated agent wiring JSON contains the same `models` object.

## Capabilities

Use a literal object. The optional `capabilities` array lists minimum requirements. Omitting it declares none.

| Capability    | Required for                       |
| ------------- | ---------------------------------- |
| `tools`       | Tool, workflow and sub-agent calls |
| `json_schema` | An agent with an output schema     |
| `stream`      | A streaming invocation             |

The inspector checks tools and output schemas. Runtime also checks streaming and confirms the selected target supports every declared capability, including those unused on the current invocation. Additional capabilities on the target are fine.

## Host configuration

Supply `agentModelResolver` alongside `agentRunner` in the host's platform services. This example uses a fixed target for local development.

```ts
import type { AgentModelResolver } from '@pikku/core/agent'

export const agentModelResolver: AgentModelResolver = async () => ({
  model: 'openai/gpt-5-mini',
  capabilities: ['stream'],
})
```

The resolver receives `{ packageName, agentName, alias, definition }`. A host with managed assignments can look up the alias, report an unassigned alias and return its configured default. Return the target's actual capabilities. Pikku checks the result before the first model call and again when a run resumes. A missing resolver or incompatible binding fails the run. Supplying a per-run `model` override is forbidden.

Packages without declarations continue to accept provider IDs and aliases from `models` in `pikku.config.json`. The existing `resolveModelAlias` helper and `PIKKU_MODEL_ALIASES` environment variable operate on that config table.

## Persisting gateway assignments

The host can supply `aiGatewayService` through its platform services. Use one stable namespace per independent gateway and share it across replicas. The Kysely implementation takes the host's database with the usual `CamelCasePlugin`.

```ts
import { KyselyAIGatewayService } from '@pikku/kysely'

const aiGatewayService = new KyselyAIGatewayService(db, 'team-production')
await aiGatewayService.init()
await aiGatewayService.seedModelAssignments(
  new Map([['reasoning', 'openai/gpt-5-mini']])
)
```

Run `pikku db generate` and `pikku db migrate` before startup. A function that requests `aiGatewayService` selects the assignment table. Usage collection has its own service key, `aiGatewayUsageService`, and its own table. Hosts managing a separate database can select `aiGatewaySchema` and `aiGatewayUsageSchema` from `@pikku/kysely` for their migrations.

Seeding preserves existing assignments. To edit an alias, read it with `getModelAssignment(alias)` and pass its revision, the alias and the new target to `updateModelAssignment(change, updatedBy)`. An `undefined` result means the alias is missing or someone else edited it. Reload before offering another edit. The gateway still checks access and model capabilities and supplies the agent resolver.

### Loading gateway storage through platform services

An addon can declare its atomic operations and consume the gateway service
interfaces from core. A host that needs dedicated connections can import
`redisAIGatewayPlatformServices` from `@pikku/redis` and
`postgresAIGatewayPlatformServices` from `@pikku/kysely-postgres`.
Call them from the host's platform factory with its services and context.
For example, given the generated `atomicFunctions` and the host's secret loaders,

```ts
const cache = await redisAIGatewayPlatformServices(
  {
    prefix,
    atomicFunctions,
    connection: async () => ({ url: await valkeyUrl() }),
  },
  host,
  context
)
try {
  const database = await postgresAIGatewayPlatformServices(
    {
      prefix,
      assignments: true,
      usage: false,
      connection: async () => ({ url: await postgresUrl() }),
    },
    host,
    context
  )
  return { ...cache, ...database }
} catch (error) {
  cache.aiGatewayCache?.stop?.()
  throw error
}
```

The factories skip connection lookup when the unit omits `aiGateway` or
the host already supplies the requested services. Return all contributed
services so Pikku can stop the owned clients. The Redis provider shares its
connection with `assignmentCache` unless one is already present. Set
`supervised: true` alongside the URL only if the host has checked readiness.

The PostgreSQL loader can return `undefined` to leave storage unconfigured.
External databases require migrations. For a dedicated database the host
manages itself, returning `{ url, provision: true }` explicitly allows the
provider to create both gateway tables and upgrade UUID receipt IDs to text.
