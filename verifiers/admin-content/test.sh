#!/bin/bash
set -e

echo "=== Admin Content Verifier Tests ==="
echo ""
npx tsx src/test-admin-content.ts
echo ""
echo "=== All tests passed ==="
