---
type: decision
title: Scrubbing is bounded and returns stable content
description: Deletions can expose new markup, but rechecking and reporting must stay within a budget.
---

# Scrubbing is bounded and returns stable content

Removing a gap can turn two harmless fragments into a comment or hidden tag.
Recheck the result, including after clipping to the output limit; do not return
intermediate markup if the pass limit is exhausted. An output cap alone does not
bound scan cost: most of a long string can be removed. Budget input before
scanning each string, and report a bounded sample plus an omission count so
repeated invisible characters cannot amplify memory through diagnostics.

Accessibility semantics are not visibility. Keep visible content marked
`aria-hidden` instead of inferring that the browser hides it. Conversely, do not
promise browser-equivalent rendering based on inline declarations alone.
