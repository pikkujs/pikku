---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku scenario run --spawn` accepts `--platform-services <module>` (repeatable, also spelled `--platformServices`, as `pikku dev` does) and passes it to the `pikku dev` it starts. Before, it printed "Warning: Unknown option: --platform-services (ignored)" and the spawned server fell back to its default services, so a project whose variables, secrets, logger or schema live in a `pikkuPlatformServices` module ran its scenarios against different ones. Without `--spawn` the option is refused, since there is no server of the run's own to give it to.
