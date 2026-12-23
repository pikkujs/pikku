---
'@pikku/core': patch
---

Pass the authenticated login ID to SessionStore.get when revalidating a resumable channel. Stores with one session per user may ignore the optional argument.
