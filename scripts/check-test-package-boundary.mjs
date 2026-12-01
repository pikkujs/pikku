#!/usr/bin/env node
// Keeps test-only code out of what a deployed app runs.
//
// @pikku/test holds the conformance suites, the scenario runtime, the recording
// tracer and the reference telemetry store. It imports node:test and
// node:assert, so none of it belongs in a user's app, and @pikku/core least of
// all. Rules:
//
//   (a) @pikku/core never names @pikku/test: not in package.json (any field,
//       an npm alias or an `imports` entry included), and not in any file of
//       the package, its tests included. Core's tests would otherwise load a
//       second copy of core from dist, and a core that needs the test kit has
//       the dependency backwards.
//   (b) A package that ships (publishable, or a template or recipe that is
//       copied into a user's app) and is not a development tool lists
//       @pikku/test, or an npm alias of it, in no field that ships
//       (dependencies, peerDependencies, optionalDependencies) and maps no
//       `imports` entry to it. A dev dependency is fine: it is stripped on
//       publish and a template's is a test dependency.
//   (c) The non-test source of such a package contains no string that names
//       @pikku/test, an alias of it, or a subpath of either. That covers static
//       and dynamic imports, require, and a template literal or a variable
//       holding the name. Source is every file of the package, not just src/.
//       A test file is one under the package's top-level test/, tests/ or
//       __tests__/, or named *.test.* or *.spec.*.
//   (d) Nothing in the non-test source of @pikku/core names a test runner:
//       node:test, node:assert, or the bare assert, assert/strict and test.
//   (e) `@pikku/core/internal/test-kit` is gone and does not come back: no
//       package, @pikku/test and test files included, names it. The test
//       package carries its own copies of what it measured core with, and
//       core's other internal subpaths stay open.
//
// `checkBoundary(root)` returns the problems; running the file prints them.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative, extname, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const TEST_PACKAGE = '@pikku/test'
const TEST_KIT_SUBPATH = '@pikku/core/internal/test-kit'
const SHIPPED_DEPS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies',
]
const ALL_DEPS = [...SHIPPED_DEPS, 'devDependencies']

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
  '.jsx',
  '.mjs',
  '.cjs',
])
const TEST_RUNNERS = new Set(['node:test', 'node:assert', 'assert', 'test'])
const isTestRunner = (specifier) => {
  const root = specifier.split('/')[0]
  return (
    TEST_RUNNERS.has(specifier) ||
    TEST_RUNNERS.has(root) ||
    /^node:(test|assert)(\/|$)/.test(specifier)
  )
}

/** Test files are the package's own top-level test directory and *.test.* / *.spec.* files. */
const isTestFile = (relPath) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(relPath) ||
  /^(test|tests|__tests__)\//.test(relPath.split(sep).join('/'))

/** Source with comments removed; string and template literals are kept whole. */
export const stripComments = (code) => {
  let out = ''
  let i = 0
  while (i < code.length) {
    const c = code[i]
    const next = code[i + 1]
    if (c === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i++
    } else if (c === '/' && next === '*') {
      i += 2
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i++
      i += 2
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1
      while (j < code.length && code[j] !== c) {
        if (code[j] === '\\') j++
        if (c !== '`' && code[j] === '\n') break
        j++
      }
      out += code.slice(i, j + 1)
      i = j + 1
    } else {
      out += c
      i++
    }
  }
  return out
}

const LITERAL_RE = /(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g
const literalsOf = (code) =>
  [...stripComments(code).matchAll(LITERAL_RE)].map((m) => m[2])

const walkFiles = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      // A nested package.json starts another package, which is checked on its own.
      try {
        statSync(join(full, 'package.json'))
        continue
      } catch {
        // not a package
      }
      walkFiles(full, out)
    } else if (SOURCE_EXT.has(extname(entry))) out.push(full)
  }
  return out
}

const findPackages = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) findPackages(full, out)
    else if (entry === 'package.json') {
      try {
        const pkg = JSON.parse(readFileSync(full, 'utf8'))
        out.push({ pkg, dir: dirname(full) })
      } catch {
        // not a manifest
      }
    }
  }
  return out
}

const stringsIn = (value, out = []) => {
  if (typeof value === 'string') out.push(value)
  else if (value && typeof value === 'object')
    for (const v of Object.values(value)) stringsIn(v, out)
  return out
}

/** Every specifier that resolves to @pikku/test in this package: the name, npm aliases, `imports` keys. */
const aliasesOf = (pkg) => {
  const aliases = new Set([TEST_PACKAGE])
  for (const field of [...ALL_DEPS, 'optionalDependencies']) {
    for (const [name, range] of Object.entries(pkg[field] ?? {})) {
      if (typeof range === 'string' && range.startsWith(`npm:${TEST_PACKAGE}`))
        aliases.add(name)
    }
  }
  for (const [key, target] of Object.entries(pkg.imports ?? {})) {
    if (
      stringsIn(target).some((t) =>
        [...aliases].some((a) => t === a || t.startsWith(`${a}/`))
      )
    )
      aliases.add(key.replace(/\/?\*$/, ''))
  }
  return aliases
}

const namesAlias = (literal, aliases) =>
  [...aliases].some((a) => literal === a || literal.startsWith(`${a}/`))

export const checkBoundary = (root) => {
  const problems = []
  const packages = []
  for (const top of ['packages', 'templates', 'recipes']) {
    try {
      packages.push(
        ...findPackages(join(root, top)).map((p) => ({ ...p, top }))
      )
    } catch {
      // no such tree
    }
  }

  for (const { pkg, dir } of packages) {
    if (!pkg.name) continue
    for (const file of walkFiles(dir)) {
      const literals = literalsOf(readFileSync(file, 'utf8'))
      if (
        literals.some(
          (l) => l === TEST_KIT_SUBPATH || l.startsWith(`${TEST_KIT_SUBPATH}/`)
        )
      ) {
        problems.push(
          `(e) ${relative(root, file)} names ${TEST_KIT_SUBPATH}, which no longer exists`
        )
      }
    }
  }

  for (const { pkg, dir, top } of packages) {
    if (!pkg.name) continue
    const where = relative(root, dir)
    const aliases = aliasesOf(pkg)
    const isCore = pkg.name === '@pikku/core'
    const copiedIntoApps = top === 'templates' || top === 'recipes'
    const ships = copiedIntoApps || !pkg.private
    const scanned = isCore || (ships && !isDevTool(pkg.name))
    if (!scanned) continue

    if (isCore) {
      const manifest = readFileSync(join(dir, 'package.json'), 'utf8')
      if (manifest.includes(TEST_PACKAGE)) {
        problems.push(`(a) ${where}/package.json names ${TEST_PACKAGE}`)
      }
    } else {
      for (const field of SHIPPED_DEPS) {
        for (const [name, range] of Object.entries(pkg[field] ?? {})) {
          if (
            aliases.has(name) &&
            (name === TEST_PACKAGE || String(range).startsWith('npm:'))
          ) {
            problems.push(
              `(b) ${where} (${pkg.name}) ships ${TEST_PACKAGE} in ${field}${name === TEST_PACKAGE ? '' : ` as ${name}`}; use devDependencies`
            )
          }
        }
      }
      for (const [key, target] of Object.entries(pkg.imports ?? {})) {
        if (stringsIn(target).some((t) => namesAlias(t, aliases))) {
          problems.push(
            `(b) ${where} (${pkg.name}) maps its imports entry ${key} to ${TEST_PACKAGE}`
          )
        }
      }
    }

    for (const file of walkFiles(dir)) {
      const rel = relative(dir, file)
      const inTests = isTestFile(rel)
      if (inTests && !isCore) continue
      const literals = literalsOf(readFileSync(file, 'utf8'))
      const shown = relative(root, file)
      if (literals.some((l) => namesAlias(l, aliases))) {
        problems.push(
          isCore
            ? `(a) ${shown} names ${TEST_PACKAGE}`
            : `(c) ${shown} names ${TEST_PACKAGE} from non-test source`
        )
      }
      if (isCore && !inTests && literals.some(isTestRunner)) {
        problems.push(
          `(d) ${shown} names node:test, node:assert or a bare test runner`
        )
      }
    }
  }
  return problems
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
  const problems = checkBoundary(ROOT)
  if (problems.length > 0) {
    console.error(
      `Test-only code reached production code:\n  ${problems.join('\n  ')}`
    )
    process.exit(1)
  }
  console.log(
    `✓ ${TEST_PACKAGE} stays out of core and out of every package a deployed app runs`
  )
}
