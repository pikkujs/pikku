---
'@pikku/cli': patch
---

In a project with a `main` package, every command now writes the one generated tree into `<main>/.pikku`. The root run used to write a second, full tree at `<root>/.pikku`, and the scaffold imported that one instead of the main package's. Callers no longer need `-o` or a root `.pikku` ignore.
