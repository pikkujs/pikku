---
'@pikku/harness': patch
---

The tree snapshot a harness run takes before and after each gate no longer ends the run as infra when a file `git status` listed is gone by the time it is hashed (an editor's, a formatter's or a dev server's temporary file in a live checkout). The file is left out as a deleted one is, and the others are hashed again.
