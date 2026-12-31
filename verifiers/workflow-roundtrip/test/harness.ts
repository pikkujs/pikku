import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  GraphNotStructuredError,
  GraphToDslError,
  graphToDslWorkflow,
  type SerializedWorkflowGraph,
} from '@pikku/inspector'
import {
  runInspectorBinary,
  toAnalysisOptions,
  type InspectorGoDiagnostic,
} from '@pikku/inspector/native'
import { binaryPath } from '@pikku/inspector-go'
import { projectInput } from '../../../packages/inspector/src/native/test-project-input.ts'

export const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../..'
)

export type Graph = SerializedWorkflowGraph & Record<string, any>

/** The sources that compile to a DSL graph: `pikkuWorkflowFunc` and `pikkuScenario`. */
const DSL_SOURCES = new Set(['dsl', 'scenario'])

export interface Inspected {
  graphs: Record<string, Graph>
  diagnostics: InspectorGoDiagnostic[]
}

const inspectRequest = async (
  routeFiles: string[],
  options: Record<string, unknown>,
  binary: string = binaryPath()
): Promise<Inspected> => {
  const output = await runInspectorBinary(binary, {
    routeFiles,
    options: toAnalysisOptions(options as any),
  })
  if (output.error !== undefined) throw new Error(output.error)
  const graphs = (output.state as any)?.workflows?.graphMeta ?? {}
  return { graphs, diagnostics: output.diagnostics }
}

/** A project's workflows, inspected the way `pikku all` would. */
export const inspectProject = async (
  projectDir: string
): Promise<Inspected> => {
  const input = await projectInput(projectDir)
  const options: Record<string, unknown> = { ...input.options }
  delete options.schemaConfig
  return inspectRequest(input.routeFiles, options)
}

/** A parity fixture: the listed files of a directory, complex workflows allowed. */
export const inspectFixture = (
  dir: string,
  files: string[]
): Promise<Inspected> =>
  inspectRequest(
    files.map((f) => join(dir, f)),
    {
      rootDir: dir,
      tsconfig: join(dir, 'tsconfig.json'),
      allow: { complexWorkflows: true },
    }
  )

export const dslGraphs = (inspected: Inspected): Graph[] =>
  Object.values(inspected.graphs).filter((g) => DSL_SOURCES.has(g.source))

/** Every tracked project (a directory with a pikku.config.json) in the repo. */
export const trackedProjects = (): string[] =>
  spawnSync('git', ['-C', REPO_ROOT, 'ls-files', '*pikku.config.json'], {
    encoding: 'utf8',
  })
    .stdout.split('\n')
    .filter((f) => f && !f.includes('test-fixtures'))
    .map((f) => resolve(REPO_ROOT, dirname(f)))
    .sort()

/**
 * What is left out when two graphs are compared for meaning, and why:
 *
 * - `wires` (graph): HTTP, schedule and queue triggers come from `wireWorkflow`
 *   calls beside the workflow, not from its definition.
 * - `graphHash`, `stepHash`: hashes of the whole graph or node, so they carry
 *   every source-text field below.
 * - `expression` (any node): the source text of the right-hand side, a
 *   condition, a switch subject or a sleep duration. It is whatever the author
 *   typed (`x as any`, `x!`, line breaks, a module constant's name), while the
 *   tree beside it (`expr`, `conditionExpr`, `durationExpr`) is the meaning.
 * - `sourceVar` (fanout, filter, arrayPredicate): the source text of the
 *   iterated path; a module constant keeps its name here and is inlined in
 *   `sourceExpr`, which is compared.
 * - `input` (function node): the legacy per-key input sources, read from the
 *   source text and left out when it is not a plain path; `inputExpr` is the
 *   meaning and is compared.
 * - `outputs`, `spread` (return node): the same legacy reading of a return
 *   object; `outputExpr` is compared.
 */
export const semanticView = (graph: Graph): unknown => {
  const dropText = (condition: any): any =>
    condition && typeof condition === 'object'
      ? {
          ...Object.fromEntries(
            Object.entries(condition).filter(([k]) => k !== 'expression')
          ),
          ...(Array.isArray(condition.conditions)
            ? { conditions: condition.conditions.map(dropText) }
            : {}),
        }
      : condition
  const dropNode = (node: Record<string, any>) => {
    const out: Record<string, any> = {}
    for (const [key, value] of Object.entries(node)) {
      if (['expression', 'sourceVar', 'stepHash'].includes(key)) continue
      if (node.flow === undefined && key === 'input') continue
      if (node.flow === 'return' && (key === 'outputs' || key === 'spread'))
        continue
      if (key === 'condition') out[key] = dropText(value)
      else if (key === 'branches')
        out[key] = value.map((b: any) => ({
          ...b,
          condition: dropText(b.condition),
        }))
      else if (key === 'cases' && node.flow === 'switch')
        out[key] = value.map(({ expression: _text, ...c }: any) => c)
      else out[key] = value
    }
    return out
  }
  const { wires: _wires, graphHash: _hash, nodes, ...rest } = graph
  return {
    ...rest,
    nodes: Object.fromEntries(
      Object.entries(nodes).map(([id, node]) => [id, dropNode(node as any)])
    ),
  }
}

/** Compiler refusals of a workflow or scenario: the graph is then absent from the set. */
export const refusals = (inspected: Inspected): string[] =>
  inspected.diagnostics
    .filter((d) => ['PKU641', 'PKU679'].includes(String(d.code)))
    .map((d) => `${d.code}: ${d.message.split('\n')[0]}`)

export interface RoundTripResult {
  name: string
  origin: string
  status:
    'identical' | 'same-meaning' | 'different' | 'not-compiled' | 'unsupported'
  detail?: string
  code?: string
}

const STUB_TYPES = `export declare function pikkuWorkflowFunc<In = any, Out = any>(definition: any): any
export declare function pikkuScenario<In = any, Out = any>(definition: any): any
export declare class WorkflowCancelledException {
  constructor(runId?: string, reason?: string)
}
`

const firstDifference = (a: any, b: any, path = ''): string | undefined => {
  if (JSON.stringify(a) === JSON.stringify(b)) return undefined
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDifference(a[key], b[key], `${path}/${key}`)
      if (d) return d
    }
  }
  return `${path}: ${JSON.stringify(a)?.slice(0, 160)} != ${JSON.stringify(b)?.slice(0, 160)}`
}

/**
 * Writes `graphs` back as DSL source, compiles the source with the real
 * inspector and compares each result with the graph it came from. Graphs that
 * share a name are compiled in separate directories, because the name is the
 * key of the compiled output.
 */
export const roundTrip = async (
  entries: { origin: string; graph: Graph }[],
  binary: string = binaryPath()
): Promise<RoundTripResult[]> => {
  const results: RoundTripResult[] = []
  const batches: { origin: string; graph: Graph }[][] = []
  for (const entry of entries) {
    const batch = batches.find(
      (b) => !b.some((e) => e.graph.name === entry.graph.name)
    )
    if (batch) batch.push(entry)
    else batches.push([entry])
  }

  for (const batch of batches) {
    const dir = mkdtempSync(join(tmpdir(), 'workflow-roundtrip-'))
    try {
      writeFileSync(
        join(dir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            strict: false,
            module: 'nodenext',
            target: 'esnext',
            skipLibCheck: true,
          },
          include: ['**/*.ts'],
        })
      )
      writeFileSync(join(dir, 'pikku-types.ts'), STUB_TYPES)
      const written: {
        entry: (typeof batch)[number]
        file: string
        code: string
      }[] = []
      const schemas = new Map<string, string[]>()
      for (const entry of batch) {
        try {
          const code = graphToDslWorkflow(entry.graph, {
            pikkuImportPath: './pikku-types.js',
          })
          const file = join(dir, `${entry.graph.name}.ts`)
          writeFileSync(file, code)
          written.push({ entry, file, code })
          for (const m of code.matchAll(
            /import \{ (\w+)(?: as \w+)? \} from '\.\/(.+)\.js'/g
          )) {
            if (m[2] === 'pikku-types') continue
            schemas.set(m[2]!, [...(schemas.get(m[2]!) ?? []), m[1]!])
          }
        } catch (e) {
          if (
            !(e instanceof GraphToDslError) ||
            e instanceof GraphNotStructuredError
          )
            throw e
          results.push({
            name: entry.graph.name,
            origin: entry.origin,
            status: 'unsupported',
            detail: e.message,
          })
        }
      }
      for (const [file, names] of schemas) {
        const path = join(dir, `${file}.ts`)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(
          path,
          names.map((n) => `export const ${n}: any = {}\n`).join('')
        )
      }
      if (written.length === 0) continue
      const compiled = await inspectRequest(
        written.map((w) => w.file),
        { rootDir: dir, tsconfig: join(dir, 'tsconfig.json') },
        binary
      )
      for (const { entry, code } of written) {
        const got = compiled.graphs[entry.graph.name]
        const base = { name: entry.graph.name, origin: entry.origin, code }
        if (!got) {
          const why = compiled.diagnostics
            .filter((d) => d.message.includes(`'${entry.graph.name}'`))
            .map((d) => d.message)
            .join(' | ')
          results.push({ ...base, status: 'not-compiled', detail: why })
          continue
        }
        const { wires: _w, ...original } = entry.graph
        if (JSON.stringify(original) === JSON.stringify(got)) {
          results.push({ ...base, status: 'identical' })
          continue
        }
        const a = semanticView(entry.graph)
        const b = semanticView(got)
        if (JSON.stringify(a) === JSON.stringify(b)) {
          results.push({
            ...base,
            status: 'same-meaning',
            detail: firstDifference(original, got),
          })
        } else {
          results.push({
            ...base,
            status: 'different',
            detail: firstDifference(a, b),
          })
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  return results
}
