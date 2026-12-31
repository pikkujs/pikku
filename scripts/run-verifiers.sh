#!/usr/bin/env bash
# Runs several verifiers one after another in one checkout:
#
#   scripts/run-verifiers.sh addon db-types validate
#
# Every verifier runs even when an earlier one fails, and each is capped so that
# one that never exits cannot hide the ones after it. Exits 1 if any failed.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ $# -eq 0 ]; then
  echo "usage: $0 <verifier>..." >&2
  exit 2
fi

# macOS has no `timeout`.
cap=()
command -v timeout >/dev/null && cap=(timeout --signal=KILL 480)

failed=()
for verifier in "$@"; do
  start=$SECONDS
  echo "::group::${verifier}"
  (cd "verifiers/${verifier}" && ${cap[@]+"${cap[@]}"} bun run test)
  status=$?
  echo "::endgroup::"
  if [ "$status" -eq 0 ]; then
    echo "✓ ${verifier} ($((SECONDS - start))s)"
  else
    [ "$status" = 137 ] && reason="killed, most likely by the 480s cap" || reason="exit ${status}"
    echo "::error::verifier ${verifier} failed (${reason})"
    failed+=("$verifier")
  fi
done

if [ ${#failed[@]} -gt 0 ]; then
  echo "Failed: ${failed[*]}"
  exit 1
fi
