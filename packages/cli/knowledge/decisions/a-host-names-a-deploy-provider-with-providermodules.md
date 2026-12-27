---
type: decision
title: A host names a deploy provider with --providerModules, never by editing the project
description: deploy plan, deploy apply and ci take --providerModules <provider>=<module>, laid over deploy.providers for the run, so a host's private provider loads without touching the project's package.json or config
tags: cli, ci, deploy
---

# A host names a deploy provider with --providerModules, never by editing the project

A deploy provider was only ever named by `deploy.providers` in the project's
`pikku.config.json` and installed as one of its dependencies. A host with a
private provider (one that cannot be on the public registry) had to rewrite
both files before building. `pikku ci -p` refuses a dirty tree and installs with
`--frozen-lockfile`, so that rewrite could not happen in a clean worktree: the
host's provider could not reach a `pikku ci` build at all.

`--providerModules <provider>=<package or path>` on `deploy plan`, `deploy
apply` and `ci` is laid over `deploy.providers` (or over the built-in defaults
when the project lists none), so the override wins for its name and every other
provider is unchanged. It is the same shape as `--platformServices`: a path is
read from the project root, `pikku ci` keeps a path outside the project
absolute and moves one inside it into the worktree, and a package is left to be
resolved. `ci` passes it to both the plan and the apply stage, since `--fromPlan`
still resolves the provider.

`--config` was not the way: `pikku ci` refuses a config outside the repository,
and for `deploy plan` a config file replaces the project's rather than adding
to it.

**What this rules out:** a provider loaded by an environment variable, and a
host rewriting the project to name its provider.
