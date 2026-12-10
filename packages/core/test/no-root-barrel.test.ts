import { test, describe } from 'node:test'
import * as assert from 'assert'
import ts from 'typescript'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The package root was one barrel of 206 names that no bundler could take
 * apart, and the one specifier that revealed nothing about what a consumer
 * actually used.
 *
 * It is gone. Every name lives on the subpath that owns it, and every import
 * carries that subpath.
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')

const skipDirectory = new Set([
  'node_modules',
  'dist',
  '.git',
  'build',
  'coverage',
  // Agent scratch worktrees are whole Pikku projects scaffolded by whatever CLI
  // version happened to write them, so they carry specifiers this repo does not
  // own. They are gitignored and belong to no workspace, which is what puts them
  // out of scope rather than merely making them noisy.
  '.claude',
])

/** A verifier's scratch project, left behind by a run that did not clean up. */
const isScratchProject = (entry: string) => entry.startsWith('.tmp-')

/**
 * The parallel unit-test job runs other suites alongside this one, and some
 * write a fixture inside their own `src/` for the length of a test — the
 * inspector's, for one. A path listed a moment ago can be gone by the time it
 * is read, and a file that no longer exists imports nothing.
 */
const unlessGone = <T>(read: () => T): T | undefined => {
  try {
    return read()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

const walk = (dir: string, out: string[] = []): string[] => {
  for (const entry of unlessGone(() => readdirSync(dir)) ?? []) {
    if (skipDirectory.has(entry) || isScratchProject(entry)) continue
    const path = join(dir, entry)
    if (unlessGone(() => statSync(path).isDirectory())) walk(path, out)
    else if (path.endsWith('.ts') || path.endsWith('.tsx')) out.push(path)
  }
  return out
}

/**
 * Generated output belongs to whichever CLI wrote it — including the pinned
 * published one that bootstraps `packages/cli` and still emits the old
 * specifiers. What this branch's serializers emit is covered by the CLI's own
 * tests, against the template rather than its output.
 */
const isGenerated = (path: string) =>
  path.includes('.gen.') ||
  path.endsWith('.d.ts') ||
  path.includes('/.pikku/') ||
  isInspectorFixture(path)

/**
 * `inspector-parity/fixtures` are user projects the Go and Rust inspectors are
 * run on, so they import the root the way a user's app does.
 */
const isInspectorFixture = (path: string) =>
  path.includes('/inspector-parity/fixtures/')

describe('no root barrel', () => {
  /**
   * Parsed rather than grepped: several tests hold a user's file as a template
   * literal, and `import { pikkuSessionlessFunc } from '@pikku/core'` inside
   * one is fixture text for the inspector, not an import this repo makes.
   */
  test('nothing imports the package root', () => {
    const offenders: string[] = []

    for (const file of walk(repoRoot)) {
      if (isGenerated(file)) continue
      const text = unlessGone(() => readFileSync(file, 'utf8'))
      if (text === undefined) continue
      const source = ts.createSourceFile(
        file,
        text,
        ts.ScriptTarget.Latest,
        true
      )
      for (const statement of source.statements) {
        if (
          !ts.isImportDeclaration(statement) &&
          !ts.isExportDeclaration(statement)
        ) {
          continue
        }
        const specifier = statement.moduleSpecifier
        if (!specifier || !ts.isStringLiteral(specifier)) continue
        if (specifier.text !== '@pikku/core') continue
        const { line } = source.getLineAndCharacterOfPosition(
          statement.getStart(source)
        )
        offenders.push(`${relative(repoRoot, file)}:${line + 1}`)
      }
    }

    assert.deepStrictEqual(
      offenders,
      [],
      `'@pikku/core' has no root entry point. Every ` +
        `import carries the subpath that owns the name — '@pikku/core/types' ` +
        `for the shared types, '@pikku/core/services' for the services.\n\n` +
        offenders.join('\n')
    )
  })

  test('the package publishes no root entry', () => {
    const pkg = JSON.parse(
      readFileSync(join(repoRoot, 'packages/core/package.json'), 'utf8')
    )
    assert.equal(pkg.exports['.'], undefined)
    assert.equal(pkg.types, undefined)
  })
})
