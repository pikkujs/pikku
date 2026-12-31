---
type: decision
title: Feature flag declarations refuse an empty anyOf and conflicting scopes
description: validateAndBuildFeatureFlagDefinitionsMeta throws on an anyOf that is an empty list, and on a repeated flag name whose scopes differ between declarations
tags: core, flags, validation
---

# Feature flag declarations refuse an empty anyOf and conflicting scopes

`validateAndBuildFeatureFlagDefinitionsMeta` in
`packages/core/src/wirings/flag/validate-flag-definitions.ts` checks the
declared names, scopes and descriptions.

`__proto__`, `constructor` and `prototype` are reserved. A permitted name like
`toString` must still become an own property of the generated metadata.
Only an earlier declaration can supply the scopes or description for a
duplicate check. The same rule applies to configuration rows and subject
overrides at runtime. An absent key must follow the fallback path even when
its name matches a method on `Object.prototype`.

An empty `anyOf` list satisfies nobody. Omit it for a pure switch. Two
declarations for the same name must agree on their descriptions and their
`anyOf` lists, compared as sorted JSON so scope order is immaterial.

**What this rules out:** a flag that no session can satisfy, and two declarations
of one flag that disagree about who may see it.
