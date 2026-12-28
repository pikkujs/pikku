---
type: decision
title: Shared schema declarations use the exported source and name
description: Variable and cache metadata compare the exported declaration behind generated schema keys
tags: core, cache, variable, schema
---

# Shared schema declarations use the exported source and name

A cache prefix or environment variable ID can appear in the host and an
addon. Different generated schema keys agree when the lookup resolves both
to the same source file and exported variable. When either reference is
missing, only identical keys agree. Cache declarations also need the same TTL.

A variable declaration without a named schema supplies no evidence about
the schema. The first named schema for an ID becomes the reference for
later declarations. Keep the metadata for each logical name from its first
appearance, including any optional and host-provided flags.

The helpers in `src/cache/validate-cache-definitions.ts` and
`src/wirings/variable/validate-variable-definitions.ts` collect names in
maps before returning ordinary records. This keeps `constructor` and
`__proto__` available as application names.
