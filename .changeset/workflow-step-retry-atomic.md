---
'@pikku/core': patch
---

fix(workflow): a run replayed after a pass died between a step's error and its retry write takes the step back as a new attempt, rather than failing the run
