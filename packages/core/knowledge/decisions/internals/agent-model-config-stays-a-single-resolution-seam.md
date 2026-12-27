---
type: decision
title: Agent runs and resumes share model resolution
description: Declared aliases use host bindings and explicit capabilities. Other agents keep config resolution.
tags: agent
---

# Agent runs and resumes share model resolution

`resolveAgentModel` in `src/wirings/agent/agent-model-config.ts` runs during preparation and on both resume paths. An operator can change a binding while an agent waits for approval. A resume must therefore resolve the alias again and check the new target before the next model call.

The first `defineModel` opts the declaring package into a closed set of aliases. The inspector, generated union and runtime use the same export names. Looking up declarations in the agent's package keeps an addon's choices independent of the host's declarations. The host supplies the resolver and owns assignments, defaults and reporting unassigned aliases.

The inspector checks statically known requirements. Runtime also sees the actual tool list and whether this invocation streams. It checks every capability the declaration promises, even when this invocation uses only a subset. A provider ID in a per-run override or a config alias of the same name would bypass the binding check, so neither participates in this path.

With no declarations, `resolveModelConfig` and `resolveModelAlias` keep the existing provider IDs, host config table, environment overrides and per-run model selection.
