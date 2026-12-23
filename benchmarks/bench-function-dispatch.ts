// bun benchmarks/bench-function-dispatch.ts /path/to/baseline-worktree
// Measures the runner only. The schema service checks the fixture instead of timing a validator.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const scenarios = ['basic', 'proxy', 'fields', 'gated']
const iterations = 40_000

async function measure(root: string) {
  const src = resolve(root, 'packages/core/src')
  const { addFunction, runPikkuFunc } = await import(
    `${src}/function/function-runner.ts`
  )
  const { pikkuState } = await import(`${src}/pikku-state.ts`)
  const { addSchema } = await import(`${src}/schema/index.ts`)
  const { PikkuSessionService, createMiddlewareSessionWireProps } =
    await import(`${src}/services/user-session-service.ts`)
  const singletonServices = {
    logger: { info() {}, debug() {}, warn() {}, error() {} },
    secrets: {},
    schema: {
      validatesWithoutMutation: true,
      compileSchema() {},
      validateSchema(_key: string, input: { model: string }) {
        if (input.model !== 'chat') throw new Error('Invalid input')
      },
    },
  }
  const samples: Record<string, number> = {}
  const warmup = 5000
  for (const name of scenarios) {
    const gated = name === 'gated'
    const fields = name === 'fields'
    const properties = Object.fromEntries(
      Array.from({ length: 32 }, (_, i) => [`k${i}`, { type: 'string' }])
    )
    addSchema(name, {
      type: 'object',
      ...(fields && {
        properties: {
          ...properties,
          count: { type: 'integer' },
          page: { type: 'number', default: 1 },
        },
      }),
    })
    let checked = 0
    addFunction(name, {
      func: async (_: unknown, input: unknown) => input,
      ...(gated && {
        scopes: ['chat'],
        permissions: {
          access: async () => {
            checked++
            return true
          },
        },
        middleware: [
          async (_: unknown, __: unknown, next: () => Promise<void>) => next(),
        ],
      }),
    })
    pikkuState(null, 'function', 'meta')[name] = {
      pikkuFuncId: name,
      sessionless: !gated,
      inputSchemaName: name === 'basic' ? null : name,
      outputSchemaName: null,
      singletonServicesOnly: true,
    }
    const data = () => ({
      model: 'chat',
      messages: [{ role: 'user', content: 'hi' }],
      count: '22',
    })
    const run = async (count: number) => {
      for (let i = 0; i < count; i++) {
        const sessionService = new PikkuSessionService()
        if (gated)
          sessionService.setInitial({ userId: 'abc', scopes: ['chat'] })
        const input = await runPikkuFunc('http', name, name, {
          singletonServices,
          sessionService,
          data,
          auth: gated,
          coerceDataFromSchema: true,
          wire: {
            trace: { traceId: '1234', sampled: false },
            ...createMiddlewareSessionWireProps(sessionService),
          },
        })
        if (
          input.model !== 'chat' ||
          (fields && (input.count !== 22 || input.page !== 1))
        ) {
          throw new Error('Incorrect dispatch result')
        }
      }
    }
    await run(warmup)
    const start = process.cpuUsage()
    await run(iterations)
    const delta = process.cpuUsage(start)
    samples[name] = (delta.user + delta.system) / iterations
    if (gated && checked !== iterations + warmup)
      throw new Error('Permission skipped')
  }
  return samples
}

if (process.argv[2] === '--sample') {
  console.log(JSON.stringify(await measure(process.argv[3]!)))
} else {
  const baseline = process.argv[2]
  if (!baseline) throw new Error('Pass the baseline Pikku worktree path')
  const candidate = resolve(import.meta.dir, '..')
  const sample = (root: string): Record<string, number> =>
    JSON.parse(
      execFileSync(process.execPath, [import.meta.path, '--sample', root], {
        encoding: 'utf8',
      })
    )
  const pairs = []
  for (let round = 0; round < 8; round++) {
    const pair =
      round % 2 === 0
        ? { baseline: sample(baseline), candidate: sample(candidate) }
        : { candidate: sample(candidate), baseline: sample(baseline) }
    console.log(JSON.stringify(pair))
    pairs.push(pair)
  }
  for (const name of scenarios) {
    const ratios = pairs
      .map(({ baseline, candidate }) => candidate[name]! / baseline[name]!)
      .sort((a, b) => a - b)
    const median = (ratios[3]! + ratios[4]!) / 2
    console.log(
      name,
      'paired CPU change',
      ((median - 1) * 100).toFixed(1) + '%',
      'lower CPU in',
      ratios.filter((ratio) => ratio < 1).length,
      'of 8 pairs'
    )
  }
}
