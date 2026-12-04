---
type: decision
title: Review output is evidence, not a new text channel
description: Only the input supplies passages; an incomplete review cannot clear content.
---

# Review output is evidence, not a new text channel

The reviewer is itself exposed to prompt injection. Model-written rationales
and quotes would create another route for instructions into the caller, even
when the original content never made it through. Categories and offsets give
callers something to investigate without returning a new string from the
reviewer. A quote is copied from the scrubbed input and is still untrusted.

Use the singleton Pikku runner directly for this one tool-free classification
step. Wiring a second app agent would bring in unrelated permissions, history,
and middleware; borrowing the current agent's runner parameters could bring
its tool menu or instructions with them. A verdict cannot grant a capability.

A capped or partially reviewed value is not cleared, even if some chunks came
back safe. In middleware, enabling review means opting into withholding on a
failure as well as a flag. Applications that only want deterministic changes
can omit the model rather than silently falling back to scrub-only on error.
