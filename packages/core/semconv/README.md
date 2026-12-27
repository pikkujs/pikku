# Pikku telemetry conventions

Use the [OpenTelemetry registry](https://github.com/open-telemetry/semantic-conventions) for shared concepts and the [GenAI registry](https://github.com/open-telemetry/semantic-conventions-genai) for `gen_ai.*`. Define Pikku-specific attributes in [model/registry.yaml](model/registry.yaml). [exports.json](exports.json) selects the fixed span and event attributes Pikku can send. The existing dynamic `db.*` plugin rule remains separate.

## Review a change

Run from the monorepo root on macOS or Linux with Bun, curl and tar with xz support.

```sh
bun run otel:generate
git diff -- packages/core/src/otlp/attribute-kinds.generated.ts
bun run otel:check
```

The first run downloads pinned release assets into `.tmp/otel`. Every run verifies SHA-256 checksums before use. [Weaver](https://github.com/open-telemetry/weaver) validates the Pikku model. The generator reads the base attribute definitions from the two resolved OpenTelemetry registries, applies the export selection, then writes the TypeScript used by the exporter. CI runs the check without rewriting files. Applications need only the compiled core package.

1. Look up the attribute in the relevant upstream registry and verify its meaning and units. For a new Pikku concept, add a definition with a safe example under `pikku.*`.
2. Review sensitivity, cardinality and the destination column type before adding the name to `exports.json`. Keep payloads, secrets, cache keys and unbounded identifiers out of metrics.
3. Exercise the producing instrumentation and its readers. Check behaviour with old telemetry before migrating names or types.

## Upgrade upstream definitions

Pin versions and release asset digests together in `scripts/otel/generate.mjs`. Inspect the upstream changes and the generated diff. The generator rejects missing definitions, unreviewed deprecations, duplicate names and unsupported types. New upstream definitions are never selected automatically.

Four existing differences remain visible during generation. The database and messaging system fields predate `db.system.name` and `messaging.system.name`. Remote calls still use `rpc.service`. Pikku writes one GenAI finish reason to a string column where the upstream definition uses a string array. Migrate each producer, reader and stored representation together before removing the exception.

This check covers fixed span and event keys and their storage types. Resource attribution, instrument units, signal-specific required attributes and live traffic need separate checks.
