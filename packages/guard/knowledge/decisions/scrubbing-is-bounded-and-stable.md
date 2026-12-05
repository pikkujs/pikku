---
type: decision
title: Scrubbing is bounded and returns stable content
description: Deletions can expose new markup, but rechecking and reporting must stay within a budget.
---

# Scrubbing is bounded and returns stable content

Removing a gap can turn two harmless fragments into a comment or hidden tag.
Recheck the result, including after clipping to the output limit; do not return
intermediate markup if the pass limit is exhausted. Clip only after the
untruncated string is stable: clipping earlier can retain markup slated for
removal instead of the visible text that follows it. An output cap alone does
not bound scan cost: most of a long string can be removed. Budget input before
scanning each string, and report a bounded sample plus an omission count so
repeated invisible characters cannot amplify memory through diagnostics. Join
retained slices in batches to avoid a string rope with millions of small parts.
The HTML parser needs text nodes and their locations, but not a second copy of
their content: the scrubber reads spans of the original source. Benchmark the
full input budget in separate processes with `benchmarks/bench-guard-scrub.ts`.

Standalone scrubbing accepts multi-megabyte pages because fetched HTML often
exceeds the output budget. Middleware keeps a smaller default input budget
because a single agent step can contain many messages and tool results.

Accessibility semantics are not visibility. Keep visible content marked
`aria-hidden` instead of inferring that the browser hides it. Conversely, do not
promise browser-equivalent rendering based on inline declarations alone.
