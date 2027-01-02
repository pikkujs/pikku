import assert from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const srcDir = join(import.meta.dirname, '../../../src')
const workflowsDir = join(srcDir, 'functions/workflows')
const allWorkflow = readFileSync(join(workflowsDir, 'all.workflow.ts'), 'utf8')

const allSourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? allSourceFiles(join(dir, entry.name))
      : entry.name.endsWith('.ts')
        ? [join(dir, entry.name)]
        : []
  )

const steps = [
  ...allWorkflow.matchAll(/workflow\.do\(\s*'([^']+)',\s*(?:'([^']+)'|async)/g),
].map((m) => ({ name: m[1]!, rpc: m[2] }))

test('allWorkflow is a DSL workflow whose steps are all named pikku functions', () => {
  assert.match(allWorkflow, /pikkuWorkflowFunc</)
  assert.ok(steps.length > 100)
  assert.deepEqual(
    steps.filter((s) => s.rpc === undefined),
    [],
    'a step must name a function, not carry an inline body'
  )
})

test('allWorkflow gives every step its own name', () => {
  const seen = new Set<string>()
  const duplicated = steps
    .map((s) => s.name)
    .filter((name) => (seen.has(name) ? true : (seen.add(name), false)))
  assert.deepEqual(duplicated, [])
})

test('every function allWorkflow calls is exported by the CLI', () => {
  const exported = new Set(
    allSourceFiles(join(srcDir, 'functions')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/export const (\w+)\s*=/g)].map(
        (m) => m[1]!
      )
    )
  )
  const missing = [...new Set(steps.map((s) => s.rpc!))].filter(
    (rpc) => !exported.has(rpc)
  )
  assert.deepEqual(missing, [])
})

test('allWorkflow writes every scaffold it can find missing before it inspects again', () => {
  const allSteps = readFileSync(join(workflowsDir, 'all.steps.ts'), 'utf8')
  const generators = new Set(
    [...allSteps.matchAll(/generator: '(\w+)'/g)].map((m) => m[1]!)
  )
  assert.ok(generators.size > 5)
  const written = new Set(
    steps.filter((s) => s.name.startsWith('Scaffold ')).map((s) => s.rpc!)
  )
  assert.deepEqual(
    [...generators].filter((generator) => !written.has(generator)),
    [],
    'a scaffold written late is missing from what the first run generates'
  )
})

test('scopes and roles are written again once the scaffolds of the same run were inspected', () => {
  const names = steps.map((s) => s.name)
  const inspected = names.indexOf('Re-inspect after agents')
  assert.ok(names.indexOf('Admin functions') < inspected)
  for (const rpc of ['pikkuScopes', 'pikkuRoles'])
    assert.ok(
      steps.slice(inspected).some((s) => s.rpc === rpc),
      `${rpc} never sees what a first build scaffolds, such as the admin addon's scopes`
    )
})
