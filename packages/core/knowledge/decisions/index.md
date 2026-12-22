---
type: overview
title: Decisions
description: Rules chosen in @pikku/core, and what each one rules out
---

# Decisions

A rule that was chosen, and what it rules out.

Each note here replaces a comment that was carrying reasoning inside the source.
If you are about to "clean up" something in core that looks pointless, search
here first — several of these exist because the obvious simplification was tried
and broke something.

<!-- pikku:knowledge-index -->

- [Realtime rooms have one owner per resource](realtime-room-ownership.md) — Keep the live roster local to a resource owner and the ordered edits in application storage.
- [collections](collections/index.md) — rules about what core holds of the collection backend and how its functions are guarded, and why
- [internals](internals/index.md) — a rule about how it works under the hood, and why
- [security](security/index.md) — a rule about who may do what

<!-- /pikku:knowledge-index -->
