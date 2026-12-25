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

**It is a token scan, not an inspector helper and not an lint rule.** The
compiler API belongs in the `pikku-inspect` binary, but a helper there means a
new binary release for every platform. The lint rule route (`no-restricted-globals`
and `no-restricted-imports` with `allowTypeImports`, through
`LINT_POLICY_RULES`, exempted with `// eslint-disable-next-line … -- reason`)
was considered. It needs `pikku enable lint` to have written the entries,
only runs in the last phase and not under `--skipTypecheck`, and cannot give the
rule a PKU code or the `lint.timers` severity the other validate checks share.
The token scan runs with no setup, so it is the universal fallback; a project
that wants the lint rule form can still add the rules itself. What the rule needs
is "is this identifier called, outside a comment, string, template or regex",
which a small lexer answers, and the unit tests do not need the binary.
**Not caught:** an alias (`const t = setTimeout; t()`), a computed member
(`globalThis['setTimeout']`). **Not flagged:** a method declaration named like a
timer (class, object literal, interface, `abstract`, `static`) and an
`import type … from 'node:timers'`.

**Scope is the inspector's file set.** `findSourceFiles` over the project's
source directories with the config's `ignoreFiles` (default: tests,
`node_modules`, `dist`), so what is bundled is what is checked. `.ts`, `.mts`,
`.cts` only; dot directories, `.gen.*` and `.d.ts` are skipped, and so are
`*.test.*`, `*.spec.*` and `test/`, `tests/`, `__tests__/`. There is no frontend,
`.tsx` or `start.ts`/`bin/`/`scripts/` heuristic: a frontend that declares
`cwd: "."` must not silence the check, and a server-side rendered frontend
deploys to a serverless function, so its `.ts` is checked like any other.
Browser-only code belongs outside the source directories or in `ignoreFiles`.

**Server-target functions are exempt, lexically.** A function that declares
`deploy: 'server'` deploys to a long-running process, where timers work. The
scan finds each object literal holding `deploy: 'server'` (a function's config,
whose `func` body sits inside the same braces) and skips timer calls on those
lines; a `node:timers` import is let through in a file that has one, and the
calls it brings in are still judged where they are made. A mixed file is judged
function by function. It does not follow a helper outside the config, and does
not see a function that is `server` only through `deploy.defaultTarget` or a
serverless-incompatible service: the inspector's per-function target would, but
this check stays a token scan and builds no import graph.

**One escape, and it must explain itself.** A comment
`// pikku-allow-timer: <reason>` on the line or the line above keeps an awaited
delay inside one request, which does work in a serverless function. The marker
is only read inside a comment, and an empty reason does not count.

**Templates and recipes.** `templates/online-shop` keeps a `setInterval` sweep
in a documentation snippet, marked `pikku-allow-timer` because it is a
Node-side telemetry host. `recipes/functions` sets `lint.timers: "off"`: it is
the runtime test recipe, whose SSE stream and trigger source are timer-driven
Node examples. The Node-only tool addons `pikku-changes-cli` and
`pikku-cloud-cli` set it off beside their other lint keys. `@pikku/cli` does
not: its prebuild runs the published CLI, which rejects the unknown key until a
release carries it.
