#!/usr/bin/env node
// Keeps test-only code out of the production import graph of @pikku/core.
//
// Rule (d): nothing under packages/core/src imports node:test or node:assert.
// Core ships to every deployed app, and a test runner has no business there.
// The two directories that still hold the service test suites are allowed
// until they move to @pikku/test.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CORE_SRC = join(ROOT, 'packages', 'core', 'src')

const ALLOWED_PREFIXES = ['src/testing/', 'src/telemetry-store/testing/']
const SOURCE_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs'])
const TEST_RUNNER_IMPORT_RE =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]node:(?:test|assert)(?:\/[^'"]*)?['"]/

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (SOURCE_EXT.has(extname(entry))) out.push(full)
  }
  return out
}

const problems = []
for (const file of walk(CORE_SRC)) {
  const rel = relative(join(ROOT, 'packages', 'core'), file)
  if (ALLOWED_PREFIXES.some((prefix) => rel.startsWith(prefix))) continue
  if (TEST_RUNNER_IMPORT_RE.test(readFileSync(file, 'utf8'))) {
    problems.push(`packages/core/${rel}: imports node:test or node:assert`)
  }
}

if (problems.length > 0) {
  console.error(
    `Test-only code reached @pikku/core's production source:\n  ${problems.join('\n  ')}`
  )
  process.exit(1)
}
console.log('✓ no node:test or node:assert import under packages/core/src')
