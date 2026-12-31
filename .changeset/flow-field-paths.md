---
'@pikku/addon-flow': patch
---

`editFields`, `pick` and `splitOut` follow only the item's own fields, and refuse a field path that leads outside it.
