---
'@pikku/cli': patch
'@pikku/skills': patch
---

Add `pikku scenario mutate`: mutation-tests a scenario suite by generating mutants with StrykerJS's instrumenter and running each one through codegen, tsc and the named scenarios.

The compiled `pikku` binary now runs it, and the commands that start the CLI again (`pikku all` for a project with backends, `scenario run --spawn`, `pikku dev` with several backends) start the binary itself, not `process.argv[1]` or `npx pikku`. The binary can import the project it is run in.
