#!/bin/bash
set -euo pipefail

run_pikku() {
  if [ -f ../../cli/dist/bin/pikku.js ]; then
    node ../../cli/dist/bin/pikku.js all
    return
  fi

  : "${PIKKU_CLI_VERSION:=latest}"
  npx -y "@pikku/cli@${PIKKU_CLI_VERSION}" all
}

copy_generated_types() {
  mkdir -p dist/.pikku/rpc dist/.pikku/agent dist/.pikku/workflow
  cp .pikku/rpc/*.d.ts dist/.pikku/rpc/ 2>/dev/null || true
  # `pikku all` writes an addon's rpc maps under .pikku/addon/rpc, and consumers resolve them from
  # dist/.pikku/addon/rpc. Without this the published package has no rpc map, and every `graph:*`
  # step fails type-checking in the project that uses it (TS2322).
  mkdir -p dist/.pikku/addon/rpc
  cp .pikku/addon/rpc/*.d.ts dist/.pikku/addon/rpc/
  cp .pikku/agent/*.d.ts dist/.pikku/agent/ 2>/dev/null || true
  cp .pikku/workflow/*.d.ts dist/.pikku/workflow/ 2>/dev/null || true
  copy_addon_declarations
  copy_verbose_meta
  copy_db_meta
  copy_application_types
}

# The generated declarations under .pikku/addon (the custom types, the agent and
# workflow maps) are inputs to tsc, not something it emits, yet the declarations
# it does emit import them. Without them a consumer under skipLibCheck reads
# every `graph:*` RPC's input and output as `any`.
copy_addon_declarations() {
  local file
  for file in $(find .pikku/addon -name '*.d.ts'); do
    mkdir -p "dist/$(dirname "$file")"
    cp "$file" "dist/$file"
  done
}

# The generated files under dist/.pikku import ../../types/application-types.d.js,
# and a hand-written .d.ts is an input to tsc rather than something it emits, so
# nothing else puts it under dist.
copy_application_types() {
  mkdir -p dist/types
  cp types/*.d.ts dist/types/
}

# tsc only emits the JSON it sees imported, and nothing imports the verbose meta
# — it exists for consumers, not for this package's own runtime. Without this the
# published addon ships only the stripped copy, which has had `description`
# removed, and every function it exports is offered to a model under its bare
# name.
copy_verbose_meta() {
  local file
  for file in $(find .pikku -name '*-verbose.gen.json'); do
    mkdir -p "dist/$(dirname "$file")"
    cp "$file" "dist/$file"
  done
}

# The consumer resolves this through the package name and refuses an addon that
# publishes none, so it must ship even when it is empty. Not silenced: `pikku
# all` always writes it for an addon, so a missing file is a broken build.
copy_db_meta() {
  mkdir -p dist/.pikku/addon/db
  cp .pikku/addon/db/pikku-db-meta.gen.json dist/.pikku/addon/db/
}

if [ "${1:-}" = "pikku" ]; then
  run_pikku
  exit 0
fi

rm -rf dist tsconfig.tsbuildinfo
run_pikku
tsc
copy_generated_types
