# Reusable CI workflow

`.github/workflows/pikku-checks.yml` runs the checks of `pikku ci` as parallel GitHub Actions jobs. Call it from any Pikku project:

```yaml
# .github/workflows/ci.yml
name: CI
on: [push, pull_request]
jobs:
  checks:
    uses: pikkujs/pikku/.github/workflows/pikku-checks.yml@main
```

Pin `@main` to a commit SHA or branch of your choice. The caller repository can be in another organisation only if `pikkujs/pikku` is public (it is) or its Actions access setting allows it.

## Jobs

`prepare` installs, runs your pre-step, then the same stages as `pikku ci` in the same order: `bootstrap`, `all --failOnError`, `db migrate --localOnly` (when `db/sqlite` or `db/postgres` exists, never against a `DATABASE_URL`), your `post-codegen` command when given, and `app build`. It packs everything git does not track (except `node_modules`), empty folders included, into one tarball and puts it in the Actions cache, so the checks use none of the account's artifact storage. `validate`, `audit`, `test` and `tsc` then run side by side, each with a cached install and that tarball. GitHub removes it when it has not been used for 7 days.

Only the check stages are here. Deploying (`pikku ci -p <provider> --deploy`) is not generic and stays in your own workflow.

## Inputs

| Input                | Default                                                | Mirrors                                                                                                  |
| -------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `working-directory`  | `.`                                                    | where `pikku.config.json` lives                                                                          |
| `bun-version`        | empty: `packageManager` in `package.json`, else latest |                                                                                                          |
| `pre-step`           | empty                                                  | a shell command run after install, before codegen                                                        |
| `skip-tests`         | `false`                                                | `pikku ci --skip-tests`                                                                                  |
| `audit-baseline`     | empty (uses `.deploy/audit.json` if present)           | `pikku ci --audit-baseline`                                                                              |
| `skip-deploy-checks` | `false`                                                | `pikku ci --skip-deploy-checks`                                                                          |
| `validate-blocking`  | `true`                                                 | `false` makes findings annotate without failing                                                          |
| `audit-blocking`     | `true`                                                 | same, for audit (the threshold is `high`, as in `pikku ci`)                                              |
| `fail-on-error`      | `true`                                                 | `false` drops `--failOnError` from `pikku all`: codegen diagnostics are reported but do not fail prepare |
| `post-codegen`       | empty                                                  | a shell command run after `pikku all` and before `pikku app build`, for steps that read `.pikku` output  |
| `test-command`       | `bun run --bun test`                                   | the command the test job runs (e.g. `bun run test` when `--bun` breaks node:test suites)                 |
| `tsc`                | `true`                                                 | runs `bun run --bun tsc` when the project has it                                                         |
| `runs-on`            | `ubuntu-24.04`                                         |                                                                                                          |

`--provider`, `--deploy`, `--keep-worktree`, `--worktree-dir`, `--migrations-applied`, `--secrets-set` and `--platform-services` and `--provider-modules` only apply to the deploy path and have no input.
