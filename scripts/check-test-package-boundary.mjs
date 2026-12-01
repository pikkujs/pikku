#!/usr/bin/env node
// Keeps test-only code out of what a deployed app runs.
//
// @pikku/test holds the conformance suites, the recording tracer and the
// reference telemetry store. It imports node:test and node:assert, so none of it
// belongs in a user's app, and @pikku/core least of all. Four rules:
//
//   (a) packages/core/package.json names @pikku/test in no field, devDependencies
//       included. Core's own tests would then load a second copy of core from
//       dist, and a core that needs the test kit has the dependency backwards.
//   (b) A publishable package outside DEV_TOOLS lists @pikku/test in no field
//       that ships (dependencies, peerDependencies, optionalDependencies). A dev
//       dependency is fine: it is stripped on publish.
//   (c) The non-test source of a package outside DEV_TOOLS imports nothing from
//       @pikku/test.
//   (d) Nothing under packages/core/src imports node:test or node:assert.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TEST_PACKAGE = '@pikku/test'
const SHIPPED_DEPS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies',
]
const ANY_DEPS = [
  ...SHIPPED_DEPS,
  'devDependencies',
  'peerDependenciesMeta',
  'bundledDependencies',
  'bundleDependencies',
]

/** Development-time tools: they run on a developer's machine or in CI, never in a deployed app. */
const DEV_TOOLS = [
  TEST_PACKAGE,
  '@pikku/cli',
  '@pikku/playwright',
  '@pikku/harness',
  '@pikku/create',
  '@pikku/skills',
  '@pikku/knowledge',
  '@pikku/code-edit',
]
const isDevTool = (name) =>
  DEV_TOOLS.includes(name) ||
  name.startsWith('@pikku/inspector') ||
  /^@pikku\/addon-.*-cli$/.test(name)

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.deploy',
  '.pikku',
  'target',
])
const SOURCE_EXT = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.mjs',
  '.cjs',
])
const isTestFile = (p) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) ||
  /(^|\/)(test|tests|__tests__)\//.test(p)
const IMPORT_RE =
  /(?:\b(?:import|export)\s+(?:type\s+)?[\w*{}\s,$]*?\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]((?:@[^'"/]+\/)?[^'"/]+)(?:\/[^'"]*)?['"]/g
const TEST_RUNNER_IMPORT_RE =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]node:(?:test|assert)(?:\/[^'"]*)?['"]/

function walk(dir, match, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, match, out)
    else if (match(entry)) out.push(full)
  }
  return out
}

const packages = []
for (const file of walk(join(ROOT, 'packages'), (e) => e === 'package.json')) {
  try {
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    if (pkg.name) packages.push({ pkg, dir: dirname(file) })
  } catch {
    continue
  }
}

const problems = []

const core = packages.find(({ pkg }) => pkg.name === '@pikku/core')
for (const field of ANY_DEPS) {
  if (core.pkg[field]?.[TEST_PACKAGE] !== undefined) {
    problems.push(
      `(a) packages/core/package.json names ${TEST_PACKAGE} in ${field}`
    )
  }
}

for (const { pkg, dir } of packages) {
  if (isDevTool(pkg.name)) continue
  const where = relative(ROOT, dir)
  if (!pkg.private) {
    for (const field of SHIPPED_DEPS) {
      if (pkg[field]?.[TEST_PACKAGE] !== undefined) {
        problems.push(
          `(b) ${where} (${pkg.name}) ships ${TEST_PACKAGE} in ${field}; use devDependencies`
        )
      }
    }
  }
  const srcDir = join(dir, 'src')
  try {
    statSync(srcDir)
  } catch {
    continue
  }
  for (const file of walk(srcDir, (e) => SOURCE_EXT.has(extname(e)))) {
    const rel = relative(ROOT, file)
    if (isTestFile(rel)) continue
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
      if (m[1] === TEST_PACKAGE) {
        problems.push(`(c) ${rel} imports ${TEST_PACKAGE} from non-test source`)
        break
      }
    }
  }
}

const coreSrc = join(ROOT, 'packages', 'core', 'src')
for (const file of walk(coreSrc, (e) => SOURCE_EXT.has(extname(e)))) {
  if (TEST_RUNNER_IMPORT_RE.test(readFileSync(file, 'utf8'))) {
    problems.push(
      `(d) ${relative(ROOT, file)} imports node:test or node:assert`
    )
  }
}

if (problems.length > 0) {
  console.error(
    `Test-only code reached production code:\n  ${problems.join('\n  ')}`
  )
  process.exit(1)
}
console.log(
  `✓ ${TEST_PACKAGE} stays out of core and out of every package a deployed app runs`
)
