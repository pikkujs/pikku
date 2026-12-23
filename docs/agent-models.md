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

| Capability | Required for |
| --- | --- |
| `tools` | Tool, workflow and sub-agent calls |
| `json_schema` | An agent with an output schema |
| `stream` | A streaming invocation |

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
