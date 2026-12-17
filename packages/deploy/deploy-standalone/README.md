# @pikku/deploy-standalone

Standalone deploy adapter for Pikku. Bundles a project into a single unit and
ships it as either a `bundle.js` run with Node (`@pikku/node-http-server`), or a
self-contained executable compiled with `bun build --compile`
(`@pikku/bun-server`).

Build-time only — it never runs inside the deployed process.

## Install

```bash
npm install -D @pikku/deploy-standalone
```

## Usage

```bash
npx pikku deploy --provider standalone          # node bundle
npx pikku deploy --provider standalone
```

## Serving local files

When the project configures built-in `content`, provision a dedicated
`PIKKU_CONTENT_SIGNING_KEY` in the platform secret service. Without one, supply
the key as a runtime environment variable. Generate 32 random bytes once per
stage with `openssl rand -base64 32`. The server requires at least 32 characters.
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
