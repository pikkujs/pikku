#!/bin/bash
set -euo pipefail

run_pikku() {
  if [ -f ../../cli/dist/bin/pikku.js ]; then
    node ../../cli/dist/bin/pikku.js "$@"
    return
  fi

  : "${PIKKU_CLI_VERSION:=latest}"
  npx -y "@pikku/cli@${PIKKU_CLI_VERSION}" "$@"
}

if [ "${1:-}" = "pikku" ]; then
  run_pikku all
  exit 0
fi

rm -rf dist tsconfig.tsbuildinfo
run_pikku all
tsc
run_pikku dist
