#!/bin/bash

# Creates the online shop the way a user does (`create-pikku --template
# online-shop`, which downloads pikkujs/template-online-shop and strips its
# website-only content), then installs, builds, type-checks and tests it
# against the packages published on npm.
#
# Usage: ./scripts/test-online-shop-template.sh [shop-ref]
#
# The shop depends on packages that may not be published yet (today
# @pikku/react-email). Every @pikku/* dependency the created shop declares is
# looked up on npm first; if any does not resolve, the run stops with a notice
# naming them and exits 0, because the shop cannot be installed as a user would
# install it. It never substitutes local or fake packages.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SHOP_REF="${1:-}"
WORK_DIR="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/online-shop-XXXXXX")"
SHOP_DIR="$WORK_DIR/shop"

log() { echo -e "\033[0;34m[online-shop]\033[0m $1"; }
fail() {
    echo "::error::$1"
    echo -e "\033[0;31m[online-shop]\033[0m $1" >&2
    exit 1
}

log "Creating the shop in $SHOP_DIR"
CREATE_ARGS=(--template online-shop --name shop --skip-install)
if [ -n "$SHOP_REF" ]; then
    CREATE_ARGS+=(--version "$SHOP_REF")
fi
(cd "$WORK_DIR" && node "$PROJECT_ROOT/packages/create/dist/index.js" "${CREATE_ARGS[@]}") ||
    fail "create-pikku could not create the online shop"

cd "$SHOP_DIR"

log "Checking the strip left nothing website-only behind"
leftover_markers=$(grep -rlE '(//|--)[[:space:]]*@snippet\b' --include='*.ts' --include='*.tsx' --include='*.sql' \
    --exclude-dir=node_modules --exclude-dir=.pikku . || true)
[ -z "$leftover_markers" ] || fail "@snippet markers survived the strip in: $leftover_markers"
leftover_files=$(find . -path ./node_modules -prune -o \( -name '*.example.*' -o -name 'client-examples.ts' -o -name template.json \) -print)
[ -z "$leftover_files" ] || fail "website-only files survived the strip: $leftover_files"

log "Checking every @pikku/* dependency resolves on npm"
unresolved=()
while IFS=$'\t' read -r name range; do
    if output=$(npm view "$name@$range" version 2>&1); then
        [ -n "$output" ] || unresolved+=("$name@$range (no published version matches)")
    elif grep -q E404 <<<"$output"; then
        unresolved+=("$name@$range (not on npm)")
    else
        fail "npm could not be asked about $name@$range: $output"
    fi
done < <(find . -name package.json -not -path '*/node_modules/*' -print0 |
    xargs -0 jq -r '[.dependencies, .devDependencies, .peerDependencies] | map(select(. != null) | to_entries[]) | .[] | select(.key | startswith("@pikku/")) | select(.value | test("^(workspace|file|link):") | not) | "\(.key)\t\(.value)"' |
    sort -u)

if [ ${#unresolved[@]} -gt 0 ]; then
    message="Skipping the online shop: it depends on packages that are not published yet: ${unresolved[*]}. This job builds and tests the shop once they resolve from npm."
    echo "::notice title=Online shop skipped::$message"
    log "$message"
    exit 0
fi

log "Installing"
bun install || fail "bun install failed in the created shop"

log "Generating (pikku all)"
bun run prebuild || fail "bun run prebuild failed in the created shop"

log "Building"
bun run build || fail "bun run build failed in the created shop"

log "Type-checking"
bun run tsc || fail "bun run tsc failed in the created shop"

log "Testing"
bun run test || fail "bun run test failed in the created shop"

log "The created online shop installs, builds, type-checks and passes its tests"
