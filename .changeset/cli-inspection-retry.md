---
'@pikku/cli': patch
---

Keep setup results separate from a completed inspection when a full inspection fails. Retrying `pikku all` now reports the original schema failure without a misleading PKU724 about missing singleton services.
