---
type: decision
title: setTimeout and setInterval in app code fail validate as PKU731, read by a token scan rather than the inspector
description: lint.timers defaults to error; the check scans project sources for timer calls and node:timers imports with a small lexer, skips tests, tsx, frontends and Node-only entrypoints, and a pikku-allow-timer comment keeps one awaited delay
tags: [cli, validate, lint, serverless]
---

# setTimeout and setInterval in app code fail validate as PKU731, read by a token scan rather than the inspector

`packages/cli/src/functions/validate/timer-checks.ts` holds the rule, registered
as the `worker-timers` check next to `core-import`. A serverless function stops after the
event that woke it, so a timer never fires or keeps state across requests.
The finding carries `code: 'PKU731'` (`ErrorCode.WORKER_UNFRIENDLY_TIMER`) and
reads its severity from `lint.timers` (`error` default, `warn`, `off`), from the
root config for a main package, like `lint.coreImport`.

**It is a token scan, not an inspector helper.** The compiler API belongs in the
`pikku-inspect` binary, but a helper there means a new binary release for every
platform. What the rule needs is "is this identifier called, outside a comment,
string, template or regex", which a small lexer answers, and the unit tests do
not need the binary. `readModuleSpecifiersOf` is not used either, because the
lexer sees `from`, `import(` and `require(` itself. **Not caught:** an alias
(`const t = setTimeout; t()`), a computed member (`globalThis['setTimeout']`).

**Scope.** Checked: `.ts`, `.mts`, `.cts` under the project, minus `node_modules`,
dot directories, `.gen.*` and `.d.ts`. Skipped: test files and `test/`, `tests/`,
`__tests__/`, `e2e/`; `.tsx`; the `cwd` of every declared frontend; `start.ts`,
`server.ts`, `bin/`, `scripts/`, `artifacts/` (the files the process.env and fs
rules already exempt).

**One escape.** `// pikku-allow-timer: <reason>` on the line or the line above
keeps an awaited delay inside one request, which does work in a serverless function. There is
no other per-line suppression.

**Templates and recipes.** `templates/online-shop` had one timer, a
`setInterval` sweep in a documentation snippet, now a sweep when a client asks.
`recipes/functions` sets `lint.timers: "off"`: it is the runtime test recipe,
whose SSE stream and trigger source are timer-driven Node examples. The Node-only
tool packages (`@pikku/cli`, `pikku-changes-cli`, `pikku-cloud-cli`) set it off
beside their other lint keys.
