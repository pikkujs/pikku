---
'@pikku/core': patch
---

Keep a webhook's delivery result when recording its history throws. A failed history write no longer causes the queue to repeat a successful POST or replace the receiver's error.
