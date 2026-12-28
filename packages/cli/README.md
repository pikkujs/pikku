# @pikku/cli

The Pikku CLI. Inspects your TypeScript source and generates bootstrap files,
typed clients, OpenAPI specs and deployment artifacts.

## Install

```bash
npm install -D @pikku/cli
```

## Usage

```bash
npx pikku          # generate everything from pikku.config.json
npx pikku dev      # generate, then run a dev server with hot reload
npx pikku db migrate
npx pikku deploy
```

Configuration lives in `pikku.config.json` — `backends`,
`frontends` and the `clientFiles` to emit. Generated output always goes to
`.pikku/` beside it.

## Inspector

The CLI reads your source with an inspector binary. Two engines speak the same
protocol, each shipped by its own package:

| engine | package               | binary             | built on                           | binary override          |
| ------ | --------------------- | ------------------ | ---------------------------------- | ------------------------ |
| `go`   | `@pikku/inspector-go` | `pikku-inspect`    | typescript-go (the reference)      | `PIKKU_INSPECTOR_GO_BIN` |
| `rs`   | `@pikku/inspector-rs` | `pikku-inspect-rs` | tsrs, a Rust port of typescript-go | `PIKKU_INSPECTOR_RS_BIN` |

Pick one with, in this order: `pikku all --inspector rs`, the `PIKKU_INSPECTOR`
environment variable (`go` or `rs`), the `"inspector": "rs"` key of
`pikku.config.json`, then the package default (`rs`). The helpers other tools
call (code-edit and the type diagnostics) follow the same choice.

The CLI installs both engine packages. With no engine selected, it uses Rust
when its binary is available and Go otherwise. An explicit engine choice or
`PIKKU_INSPECTOR_RS_BIN` stays strict. If an inspector starts and fails, the CLI
reports the error without trying the other engine.

Each package ships its binaries under `prebuilt/`. To use a local binary, build
`pikku-inspect` with `go build ./cmd/pikku-inspect` in `packages/inspector-go`
or `pikku-inspect-rs` with `cargo build --release` in `packages/inspector-rust`,
then set `PIKKU_INSPECTOR_GO_BIN` or `PIKKU_INSPECTOR_RS_BIN` to its path.

## Docs

https://pikku.dev/docs

## License

AGPL-3.0-only, see [LICENSE](LICENSE).

**Your project stays yours.** _[Draft wording, not yet reviewed by a lawyer]_ The code, types and files that Pikku's CLI and inspectors generate into your project are not covered by the AGPL. You can license them however you like.
