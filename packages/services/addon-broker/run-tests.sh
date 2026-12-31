#!/usr/bin/env bash
set -e
tsc -p tsconfig.json
node scripts/bundle.mjs
exec bun test ./test "$@"
