import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcRoot = join(packageRoot, 'src')

const packageJson = JSON.parse(
  readFileSync(join(packageRoot, 'package.json'), 'utf-8')
) as { exports: Record<string, string> }

/**
 * The scenario runtime, which becomes `@pikku/test/scenario`. Each of these
 * files may import its siblings in this list, and nothing else in core except
 * through a module a published subpath maps to: what `@pikku/test` can reach
 * from outside core is exactly what the `exports` map lets it reach.
 */
const SCENARIO_FILES = [
  'wirings/workflow/pikku-scenario-service.ts',
  'wirings/workflow/feature.ts',
  'wirings/workflow/scenario-coverage.ts',
  'wirings/workflow/scenario-poll.ts',
  'wirings/workflow/scenario-prose.ts',
  'wirings/workflow/scenario-surface.ts',
  'wirings/workflow/scenario-step-guards.ts',
  'wirings/workflow/scenario-run.types.ts',
  'wirings/workflow/scenario-step.types.ts',
  'wirings/workflow/scenario.types.ts',
  'services/file-scenario-run-store.ts',
].map((file) => join(srcRoot, file))

const exportTargets = new Set(
  Object.values(packageJson.exports)
    .filter((target) => target.endsWith('.js'))
    .map((target) =>
      join(srcRoot, target.replace('./dist/', '').replace(/\.js$/, '.ts'))
    )
)

const STATEMENT =
  /^\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*'(\.[^']+)'/gm

const resolveTarget = (fromFile: string, specifier: string) => {
  const base = resolve(dirname(fromFile), specifier.replace(/\.js$/, ''))
  return [`${base}.ts`, join(base, 'index.ts')].find(existsSync)
}

type Edge = {
  from: string
  target: string
  names: string[]
  typeOnly: boolean
}

const edges = (): Edge[] =>
  SCENARIO_FILES.flatMap((file) =>
    [...readFileSync(file, 'utf-8').matchAll(STATEMENT)].flatMap(
      ([, , typeKeyword, clause, specifier]) => {
        const target = resolveTarget(file, specifier!)
        assert.ok(target, `${relative(srcRoot, file)} imports ${specifier}`)
        const members = clause!
          .trim()
          .replace(/^\{|\}$/g, '')
          .split(',')
          .map((member) => member.trim())
          .filter(Boolean)
        const valueNames = members
          .filter((member) => !member.startsWith('type '))
          .map((member) => member.split(/\s+as\s+/)[0]!)
        return [
          {
            from: file,
            target,
            names: valueNames,
            typeOnly: Boolean(typeKeyword) || valueNames.length === 0,
          },
        ]
      }
    )
  )

describe('the scenario runtime reaches core only through published subpaths', () => {
  test('every import outside the scenario files lands on a module an exports entry maps to', () => {
    const outside = edges().filter(
      ({ target }) => !SCENARIO_FILES.includes(target)
    )
    const unpublished = outside
      .filter(({ target }) => !exportTargets.has(target))
      .map(
        ({ from, target }) =>
          `${relative(srcRoot, from)} -> ${relative(srcRoot, target)}`
      )
    assert.deepEqual(
      unpublished,
      [],
      'these imports reach into core internals that @pikku/test could not import:\n' +
        unpublished.join('\n')
    )
  })

  test('every value it takes from core is exported by that module', async () => {
    const missing: string[] = []
    for (const { from, target, names, typeOnly } of edges()) {
      if (typeOnly || SCENARIO_FILES.includes(target)) continue
      const loaded = (await import(pathToFileURL(target).href)) as Record<
        string,
        unknown
      >
      for (const name of names) {
        if (!(name in loaded)) {
          missing.push(
            `${relative(srcRoot, from)} imports ${name} from ${relative(srcRoot, target)}`
          )
        }
      }
    }
    assert.deepEqual(missing, [])
  })
})
