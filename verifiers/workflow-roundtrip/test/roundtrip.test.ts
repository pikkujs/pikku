import { describe, expect, test } from 'bun:test'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  REPO_ROOT,
  dslGraphs,
  inspectFixture,
  inspectProject,
  refusals,
  roundTrip,
  trackedProjects,
  type Graph,
  type RoundTripResult,
} from './harness.ts'

const FIXTURES = join(REPO_ROOT, 'inspector-parity/fixtures')

/**
 * Graphs the DSL cannot hold, with the reason. Each one is information the
 * compiler does not keep on the graph, so no source could be written for it.
 */
const UNSUPPORTED: Record<string, RegExp> = {
  // A second declaration of a name in an overlapping scope is keyed `name#2`,
  // which no source spelling reproduces.
  lateDefaultAfterBlockLiteral: /'y#2' is not an identifier/,
  lateDefaultAfterBlockStep: /'y#2' is not an identifier/,
  wfShadowsAWorkflowVariable: /is not an identifier/,
}

/** Projects that exist to hold workflows the compiler refuses. */
const REFUSES_ON_PURPOSE = ['packages/inspector-go/testdata/']

const refused: string[] = []

const collect = async () => {
  const seen = new Map<string, { origin: string; graph: Graph }>()
  const add = (origin: string, graphs: Graph[]) => {
    for (const graph of graphs) {
      const key = `${graph.name}:${JSON.stringify(graph)}`
      if (!seen.has(key)) seen.set(key, { origin, graph })
    }
  }
  for (const dir of trackedProjects()) {
    const origin = relative(REPO_ROOT, dir) || '.'
    try {
      const inspected = await inspectProject(dir)
      if (!REFUSES_ON_PURPOSE.some((p) => origin.startsWith(p)))
        refused.push(...refusals(inspected).map((r) => `${origin}: ${r}`))
      add(origin, dslGraphs(inspected))
    } catch (e) {
      throw new Error(`could not inspect ${origin}: ${(e as Error).message}`)
    }
  }
  for (const [fixture, files] of [
    ['workflow_edge', ['wf.ts']],
    ['workflow_expr', ['wf.ts']],
    ['workflow_spec', ['wf.ts']],
    ['scenario_compile', ['wf.ts']],
    ['scenario_virtual_users', ['src/dispatch.scenario.ts']],
  ] as const) {
    add(
      `inspector-parity/${fixture}`,
      dslGraphs(await inspectFixture(join(FIXTURES, fixture), [...files]))
    )
  }
  return [...seen.values()]
}

let corpus: ReturnType<typeof collect> | undefined
const entries = () => (corpus ??= collect())

const check = (results: RoundTripResult[]) => {
  const by = (status: RoundTripResult['status']) =>
    results.filter((r) => r.status === status)
  const sameMeaning = by('same-meaning')
  console.log(
    `workflow round trip: ${results.length} graphs, ${by('identical').length} identical, ` +
      `${sameMeaning.length} identical but for source text, ${by('unsupported').length} unsupported, ` +
      `${by('different').length} different, ${by('not-compiled').length} not compiled`
  )
  for (const r of sameMeaning)
    console.log(`  source text only: ${r.name} (${r.origin}) ${r.detail}`)

  expect(by('not-compiled').map((r) => `${r.name}: ${r.detail}`)).toEqual([])
  expect(
    by('different').map((r) => `${r.name} (${r.origin}): ${r.detail}`)
  ).toEqual([])
  const unsupported = by('unsupported')
  expect(unsupported.map((r) => r.name).sort()).toEqual(
    Object.keys(UNSUPPORTED).sort()
  )
  for (const r of unsupported) expect(r.detail).toMatch(UNSUPPORTED[r.name]!)
  expect(results.length).toBeGreaterThan(200)
  expect(refused).toEqual([])
}

describe('a compiled DSL workflow written back as source compiles to the same graph', () => {
  test('every DSL workflow and scenario in the repository, on the Go inspector', async () => {
    check(await roundTrip(await entries()))
  })

  test.skipIf(!process.env.PIKKU_INSPECTOR_RS_BIN)(
    'the source written from the Go inspector graphs compiles to the same graphs on the Rust inspector',
    async () => {
      check(
        await roundTrip(await entries(), process.env.PIKKU_INSPECTOR_RS_BIN)
      )
    }
  )
})
