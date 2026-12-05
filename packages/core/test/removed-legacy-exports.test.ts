import { resolve as resolvePathForSrc } from 'node:path'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, dirname, relative } from 'node:path'

const srcRoot = resolvePathForSrc(
  dirname(fileURLToPath(import.meta.url)),
  '../src'
)
const thisFile = fileURLToPath(import.meta.url)

/**
 * Names removed from the public surface, each with the entry point that must
 * no longer carry it.
 *
 * They survived as throwing stubs only so the pinned bootstrap CLI could
 * resolve the import; `@pikku/cli@0.12.96` emits none of them, so the stubs
 * went too.
 */
const REMOVED = [
  { name: 'addTagPermission', entry: '../src/middleware/index.js' },
  { name: 'addHTTPPermission', entry: '../src/wirings/http/index.js' },
  { name: 'ZodLike', entry: '../src/types/index.js' },
]

const REMOVED_SUBPATHS = [
  '.',
  './workflow/timeline',
  './workflow/types',
  './cli/command-parser',
]

/** Plumbing for the packages in this repository, kept off the public door. */
const INTERNAL_STATE = [
  'getAllPackageStates',
  'initializePikkuState',
  'getSingletonServices',
  'setSingletonServices',
  'getCreateWireServices',
  'addPackageServiceFactories',
]

const collectSourceFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'dist' ? [] : collectSourceFiles(entryPath)
    }
    return /\.ts$/.test(entry.name) ? [entryPath] : []
  })

describe('removed legacy exports stay removed', () => {
  test('removed entry points stay unpublished', () => {
    const { exports } = JSON.parse(
      readFileSync(join(srcRoot, '../package.json'), 'utf-8')
    )
    assert.deepEqual(
      REMOVED_SUBPATHS.filter((subpath) => subpath in exports),
      []
    )
  })

  test('state helpers are published on ./internal/state only', async () => {
    const published = await import('../src/state.js')
    const internal = await import('../src/internal-state.js')
    assert.deepEqual(Object.keys(published).sort(), [
      'pikkuState',
      'resetPikkuState',
    ])
    assert.deepEqual(Object.keys(internal).sort(), [...INTERNAL_STATE].sort())
  })

  for (const { name, entry } of REMOVED) {
    test(`${entry} no longer exports ${name}`, async () => {
      const module = await import(entry)
      assert.equal(
        name in module,
        false,
        `${entry} exports ${name} again; it was removed in #972`
      )
    })
  }

  test('no source file mentions the removed permission wrappers', () => {
    const offenders = collectSourceFiles(srcRoot)
      .filter(
        (file) =>
          file !== thisFile &&
          /\baddTagPermission\b|\baddHTTPPermission\b|\bZodLike\b/.test(
            readFileSync(file, 'utf-8')
          )
      )
      .map((file) => relative(srcRoot, file))

    assert.deepEqual(
      offenders,
      [],
      `removed names still referenced in:\n${offenders.join('\n')}`
    )
  })
})
