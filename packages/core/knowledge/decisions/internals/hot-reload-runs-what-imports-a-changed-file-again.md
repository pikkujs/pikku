---
type: decision
title: Hot reload also runs what imports a changed file again
description: A changed helper or compiler output reached no function, because only the changed file itself was re-imported; files with functions or wirings that import it now run again
tags: core, dev
---

# Hot reload also runs what imports a changed file again

The reloader used to run only the file that changed. A function keeps what its
file imported when it was loaded, so editing `lib/price.ts` replaced nothing
until the function's own file was saved too. Output of a project compiler
(`*.gen.ts` below the source directories) was not watched at all, so a running
app kept the old data after codegen.

On a change the reloader reads the imports of the project's source files and
runs each file that imports the changed one, directly or through others, and
that holds a function or a wiring. Running it evaluates its project TypeScript
imports again, so the files in between need no run of their own. A generated
file is never run itself: codegen decides what registers it.

Which files hold something is read from their text (`pikkuX(`, `wireX(`,
`defineX(`), not from the inspection, because a change is applied before codegen
has inspected it.

**What this rules out:** running every importer. A file that registers nothing
has no effect of its own, and may start something when it is run.
