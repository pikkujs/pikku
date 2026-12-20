import { errorsOfFunction, type ErrorSourceMeta } from './errors.js'
import { generateAnswer, seedOf, type GeneratedScenario } from './generate.js'
import { emptySample, manySample } from './mock-samples.js'
import type { Mock } from './read.js'
import type { RemoteContract } from './addon-functions.js'

export const MAX_DELAY_MS = 60_000

export const GENERATED_SCENARIOS = ['healthy', 'empty', 'many'] as const

export interface MockFunctionMeta extends ErrorSourceMeta {
  outputSchemaName?: string | null
}

/** What the endpoint reads about a project: its functions, schemas and `.mocks` files. */
export interface MockProject {
  functionMeta(name: string): MockFunctionMeta | undefined
  /** The output schema `name`; `owner` is the function id, so an addon function's schema is looked up in its own package. */
  schema(name: string, owner?: string): unknown
  mocks(name: string): Promise<Mock[]>
  /** The contract of a remote addon (`wireRemoteAddon`), so its functions are mocked too. */
  remoteContract?: RemoteContract
}

export interface MockRequest {
  functionName: string
  scenario?: string
  seed?: string
  delay?: string
  input?: unknown
  /** The function's real answer, when the dev server has seen one: generated scenarios are built from it. */
  sample?: unknown
}

export interface MockAnswer {
  status: number
  body: unknown
  delayMs: number
}

const fail = (status: number, message: string): MockAnswer => ({
  status,
  body: { message },
  delayMs: 0,
})

/** The scenarios a function answers to: generated, one per error class, and any `.mocks` file name. */
export const scenariosOf = (
  meta: MockFunctionMeta,
  mocks: Mock[] = []
): string[] => [
  ...new Set([
    ...GENERATED_SCENARIOS,
    ...errorsOfFunction(meta).map((e) => e.name),
    'error',
    ...mocks.map((m) => m.name),
  ]),
]

export interface CatalogScenario {
  name: string
  kind: 'healthy' | 'empty' | 'many' | 'error' | 'file'
  status?: number
  message?: string | null
}

export interface CatalogFunction {
  name: string
  description: string | null
  scenarios: CatalogScenario[]
  /** `sample` when a real answer is held for it, so generated scenarios are shaped from it. */
  source: 'sample' | 'generated'
}

/**
 * What the canvas offers: every rpc name with an output schema and the scenarios
 * `scenariosOf` gives it, tagged with a kind, and with the status and message
 * of each error class. `rpcs` maps the name called on `/rpc/<name>` to its function id.
 */
export const catalogOf = async (
  rpcs: Record<string, string>,
  project: MockProject,
  hasSample: (funcId: string) => boolean = () => false
): Promise<{ functions: CatalogFunction[] }> => {
  const functions: CatalogFunction[] = []
  for (const name of Object.keys(rpcs).sort()) {
    const funcId = rpcs[name] ?? name
    const meta = project.functionMeta(funcId) as
      (MockFunctionMeta & { description?: string; title?: string }) | undefined
    if (!meta?.outputSchemaName) continue
    const errors = new Map(errorsOfFunction(meta).map((e) => [e.name, e]))
    const scenarios = scenariosOf(meta, await project.mocks(funcId)).map(
      (scenario): CatalogScenario => {
        const thrown = errors.get(scenario)
        if (thrown)
          return {
            name: scenario,
            kind: 'error',
            status: thrown.status ?? 500,
            message: thrown.message ?? 'The request failed',
          }
        if (scenario === 'error')
          return { name: scenario, kind: 'error', status: 500, message: null }
        if ((GENERATED_SCENARIOS as readonly string[]).includes(scenario))
          return { name: scenario, kind: scenario as 'healthy' }
        return { name: scenario, kind: 'file' }
      }
    )
    functions.push({
      name,
      description: meta.description ?? meta.title ?? null,
      scenarios,
      source: hasSample(funcId) ? 'sample' : 'generated',
    })
  }
  return { functions }
}

const count = (text: string | undefined): number | undefined =>
  text === undefined || text === ''
    ? undefined
    : /^\d+$/.test(text)
      ? Number(text)
      : NaN

/**
 * The answer for one request, without waiting out its delay. The dev server
 * alone registers the endpoint; the production check is the second lock.
 */
export const answerMock = async (
  request: MockRequest,
  project: MockProject
): Promise<MockAnswer> => {
  // oxlint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  if (process.env.NODE_ENV === 'production')
    return fail(404, 'Mock answers are only served by the dev server')

  const delayParam = count(request.delay)
  if (
    delayParam !== undefined &&
    (Number.isNaN(delayParam) || delayParam > MAX_DELAY_MS)
  )
    return fail(
      400,
      `delay must be a whole number of milliseconds from 0 to ${MAX_DELAY_MS}, got "${request.delay}"`
    )
  const seedParam = count(request.seed)
  if (Number.isNaN(seedParam))
    return fail(400, `seed must be a whole number, got "${request.seed}"`)

  const meta = project.functionMeta(request.functionName)
  if (!meta) return fail(404, `No function named ${request.functionName}`)

  const scenario = request.scenario || 'healthy'
  const mocks = await project.mocks(request.functionName)
  const available = scenariosOf(meta, mocks)
  if (!available.includes(scenario))
    return fail(
      404,
      `${request.functionName} has no scenario "${scenario}". Available: ${available.join(', ')}`
    )

  const answer = (
    status: number,
    body: unknown,
    fileDelay?: number
  ): MockAnswer => ({
    status,
    body,
    delayMs: delayParam ?? fileDelay ?? 0,
  })

  const file = mocks.find((m) => m.name === scenario && m.hasData)
  if (file) {
    const status =
      file.meta?.status ?? (file.meta?.state === 'error' ? 500 : 200)
    return answer(status, file.data, file.meta?.delayMs)
  }

  const thrown = errorsOfFunction(meta).find((e) => e.name === scenario)
  if (thrown)
    return answer(thrown.status ?? 500, {
      name: thrown.name,
      message: thrown.message ?? 'The request failed',
    })
  if (scenario === 'error')
    return answer(500, { name: 'Error', message: 'Internal server error' })

  if (request.sample !== undefined) {
    const shaped =
      scenario === 'many'
        ? manySample(request.sample)
        : scenario === 'empty'
          ? emptySample(request.sample)
          : structuredClone(request.sample)
    if (shaped !== undefined) return answer(200, shaped)
  }

  const schema = meta.outputSchemaName
    ? project.schema(meta.outputSchemaName, request.functionName)
    : undefined
  if (!schema) return answer(200, null)
  const body = await generateAnswer({
    schema: schema as Record<string, unknown>,
    scenario: scenario as GeneratedScenario,
    seed: seedParam ?? seedOf(`${request.functionName}:${scenario}`),
    input: request.input,
  })
  return answer(200, body)
}
