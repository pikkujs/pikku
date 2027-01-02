---
'@pikku/cli': patch
---

`PIKKU_ENV_FILE=0` is for a host that keeps every secret and setting itself: the CLI then neither reads nor writes `.env`
files, and no longer says to put a value there. `pikku dev` also stops making an empty `.env` when every generated secret
already has a value.

A host that starts `pikku` with `bun` itself also passes bun's `--no-env-file`, as bun reads the files before the CLI runs.
