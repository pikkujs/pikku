#!/usr/bin/env bash
set -e
bun run build
exec bun test ./test "$@"
