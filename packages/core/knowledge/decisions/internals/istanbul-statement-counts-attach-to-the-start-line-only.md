---
type: decision
title: Istanbul statement counts attach to the start line only
description: The istanbul coverage reader credits a statement's hits to its first line, so an enclosing multi-line statement cannot mask an unexecuted inner one
tags: services
---

# Istanbul statement counts attach to the start line only

`IstanbulCoverageService` (`packages/core/src/services/istanbul-coverage-service.ts`)
reads instrumented counters off the `__coverage__` global and, when turning
statement maps into line hits, credits each statement's count to its _start_ line
and no other line it spans.

This is istanbul's own semantics, and the reason matters: statements nest. An
`if` block spanning ten lines has a non-zero count as soon as the `if` is
reached, and a `throw` on line six inside it that never ran has a count of zero.
Spreading the enclosing statement's count across its whole range would paint that
`throw` as covered — the uncovered branch disappears into the covered one, which
is precisely the case coverage exists to surface.

Several statements can start on one line, and the same rule decides between
them: a statement wrapped around another on that line is left out, and the
least-run of the rest is the line's count. In `if (!item) throw new Error()` the
`throw` decides, so the line is missed until it runs. In
`export const f = pikkuFunc(async () => 1)` the function body decides. The
statement around it runs once, at load, and reads zero after every reset.

**What this rules out:** taking the highest count on a line, which hides the
`throw`, or the lowest of all of them, which reports that one-line function as
never run. Also filling in `start.line`..`end.line` from a single
statement's count, or merging a nested statement's zero into its parent's total.
Any change here has to keep the innermost statement's own count as the authority
for its line.
