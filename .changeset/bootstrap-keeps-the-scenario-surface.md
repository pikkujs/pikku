---
'@pikku/cli': patch
---

`pikku bootstrap`, and `pikku all` on a project with no generated output, write the full `#pikku/scenarios` barrel wherever `@pikku/test` is installed. Bootstrap has inspected nothing, so it wrote the stub even for a project with scenario steps, and the first inspection then failed to import them (`does not provide an export named 'pikkuScenarioStep'`).

`pikku all` and the `pikku db` commands that inspect also replace a stub barrel left by an earlier run, when a source file names a scenario, step or feature definer (such as a project's first step), before the inspection imports it. A standalone `pikku bootstrap` leaves the full barrel in place even for a project with no scenarios, until the next `pikku all` writes the stub back.
