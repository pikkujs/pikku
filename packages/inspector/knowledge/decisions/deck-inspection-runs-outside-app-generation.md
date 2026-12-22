---
type: decision
title: Deck inspection runs outside app generation
description: Both native engines read a single literal pikkuSlides call in a claimed artifact on demand
tags: [inspector, slides, artifacts]
---

# Deck inspection runs outside app generation

A slide deck can be half written while its project is serving traffic. The
artifact harness requests `readSlides(fileName, source)` for that deck. The
helper parses the declaration in memory. An invalid deck produces a line
diagnostic for the harness and leaves the application build independent.

The declaration imports `pikkuSlides` from `@pikku/slides` and exports one
constant named `deck`. An ordered literal array names each slide by stable id
and by the default import of a sibling component. Notes and visibility travel
with that id when a slide moves. A spread, computed field or expression
cannot be read as a reliable editable list. Reject it before an editor
rewrites the declaration. Rendering and validating the component source
belongs to the artifact owner.

The parity suite is `test/native/slides.test.ts`. The harness verifier reads
a deck in `verifiers/harness/artifacts/slides` separately from the service.
