# @pikku/deploy-standalone

The standalone adapter bundles a project into a single unit and compiles it
with Bun AOT. The executable runs its own `@pikku/bun-server`.

## Install

```bash
npm install -D @pikku/deploy-standalone
```

## Usage

```bash
npx pikku deploy plan --provider standalone
npx pikku deploy apply --provider standalone --from-plan
```

Build with Bun 1.5 or later on the target platform. Both standalone deployments
and `pikku binary` default to `bun build --compile --aot`. A compiler error fails
the build. The executable keeps loading runtime `.env` and `bunfig.toml` files.

For a different target platform or an application that needs JIT compilation,
set `PIKKU_COMPILE_AOT=0` when building. For example, to build a Linux x64
executable on a Mac, set the target for both planning and compilation.

```sh
PIKKU_COMPILE_AOT=0 PIKKU_COMPILE_TARGET=bun-linux-x64 npx pikku deploy apply --provider standalone
```

## Serving local files

When the project configures built-in `content`, provision a dedicated
`PIKKU_CONTENT_SIGNING_KEY` in the platform secret service. Without one, supply
the key as a runtime environment variable. Generate 32 random bytes once per
stage with `openssl rand -base64 32`.
Keep the same key on every replica and preserve it across upgrades. Rotate it
and restart all replicas to revoke outstanding uploads and private downloads.

By default files live under `PIKKU_DATA_DIR/content`. Give the content service
its own route prefixes. For example, when a frontend owns `/assets`, set the
backend's `content.assetUrlPrefix` to `/files`. A platform providing its own
content service manages its own signing and routes.

### Upgrades and rollbacks

Upgrade the CLI, core and adapter together and rebuild the artifact. Before the
first rollout, also rebuild the previous application revision with the signing
adapter as a rollback target. Drain outstanding transfers, switch all replicas
together and request fresh URLs. The old and new URL formats are incompatible.
Rolling back to the original unsigned binary would also remove verification.
Keep the signing key and stored files when switching between signed builds.
Public files still allow unsigned reads.

### Bundled desktop servers

A Tauri app with `native.bundleServer` and built-in content needs a key per
installation. Provision it in the platform secret service before the first
launch, or have the desktop launcher retrieve it from the OS credential store
and set `PIKKU_CONTENT_SIGNING_KEY` on the sidecar process. Preserve it across
application updates. The generated shell doesn't provision this secret. Without
it the server exits before the window opens. Test a launch from the desktop
with no terminal environment before shipping.

## Docs

https://pikku.dev/docs
