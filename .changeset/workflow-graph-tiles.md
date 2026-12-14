---
'@pikku/workflow-graph': patch
---

Workflow graphs draw steps as small filled tiles: a white icon on the run state's colour (green done, red failed, blue running, amber waiting or undoing), or a white tile with a kind accent when there is no run. Labels sit under the tile (the step name, then the function in mono), routes the run did not take are faint and dotted, yes/no branches read Yes and No, and the layout is tighter. A step's undo (its `<step>:compensate` run row) shows as a ↶ badge, an "Undoing / Undone / Couldn't undo" line and a dashed path back over the steps being undone. Every colour is a CSS variable with a built-in fallback, so edges no longer vanish in a host without `--muted-foreground`.
