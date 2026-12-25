---
type: decision
title: pikku addons add refuses a package the installed Pikku does not fit
description: After installing, pikku addons add follows the @pikku/* packages the addon brings in and, when one needs a peer version the project does not have, takes the addon out again and names the update to run
tags: [cli, addon, install, versions]
---

# pikku addons add refuses a package the installed Pikku does not fit

Decided 2026-12-25. An app on `@pikku/core` 0.12.173 added the Valkey addon. The
install took the newest `@pikku/redis`, which needs 0.12.175. The command
reported success, and the app no longer started: `Export named
'SLOW_RUN_MEDIAN_SAMPLE' not found`.

```decision
chosen: Install, compare the @pikku/* peers of everything the addon brings in
  with what is installed, and on a mismatch undo the install, name both versions
  and say to run pikku update --update.
rules-out:
  - Predicting the versions from the registry before installing
  - Updating the project's Pikku packages as part of adding an addon
  - Only checking the addon's own peers
because: What gets installed depends on the lockfile and overrides, so only the
  result is certain. The addon's own peers were satisfied here; the conflict was
  one package further down. Updating Pikku is a decision of its own.
```

- `peerMismatches` in `src/functions/commands/addon-peers.ts` is the check. It
  resolves from each package's real folder, so isolated installs and a nested
  core are judged by what the package would really load.
- Only `@pikku/*` packages and peers count. Optional peers that are absent and
  ranges that are not semver (`workspace:*`) are left alone.
- A project past the range gets a warning, not a refusal: the addon was made for
  an older Pikku, often still works, and no update of the project would fix it.
- An addon that package.json already lists is only wired, not installed again, so
  its version stays and undoing never takes out something the project had.
- Adding an addon that is already wired fails and names the wiring. `--name`
  wires it a second time, under a name nothing else uses (`nameToWire`).
