import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A scenario hook is the one scenario primitive that is never registered — it
 * runs in process, is passed by value on the config, and has no name in any
 * generated map. It still gets a factory, because a factory is what gives an
 * inline function a call site to be contextually typed from: without one every
 * hook has to carry a type annotation, and every other primitive infers.
 *
 * So the contract here is inference, not registration: written inline through
 * `pikkuScenarioHook`, the wire is typed (its `virtualUsers` are reachable, a member
 * that does not exist is an error) and the result still satisfies `before` /
 * `after` on a scenario config.
 */
const HERE = dirname(fileURLToPath(import.meta.url))

/** Written inside the package so the fixture resolves @pikku/core from node_modules. */
const FIXTURE_ROOT = join(HERE, '../../../..')

/**
 * The hook half of the emitted types, lifted verbatim from the template
 * literal that emits it (so the template's escaped backticks and dollar signs
 * come back to their emitted form).
 */
const hookTypes = (): string => {
  const source = readFileSync(
    join(
      HERE,
      '../../../../src/functions/wirings/workflow/serialize-scenario-types.ts'
    ),
    'utf-8'
  )
  const start = source.indexOf('/**\n * A scenario lifecycle hook:')
  const end = source.indexOf('/**\n * A scenario: a complex workflow')
  assert.ok(start > 0 && end > start, 'hook block not found in the serializer')
  return source.slice(start, end).replace(/\\`/g, '`').replace(/\\\$/g, '$')
}

/** A slice of the serializer source, un-escaped back to its emitted form. */
const emitted = (from: string, to: string): string => {
  const source = readFileSync(
    join(
      HERE,
      '../../../../src/functions/wirings/workflow/serialize-scenario-types.ts'
    ),
    'utf-8'
  )
  const start = source.indexOf(from)
  const end = source.indexOf(to, start)
  assert.ok(start > 0 && end > start, `block not found: ${from}`)
  return source.slice(start, end).replace(/\\`/g, '`').replace(/\\\$/g, '$')
}

/** The lifecycle fields every scenario config shares. */
const lifecycleTypes = (): string =>
  emitted('/**\n * The lifecycle fields', 'type PikkuScenarioConfigWithSchema<')

/** The generic (non-schema) overload and its implementation, as emitted. */
const genericOverload = (): string =>
  emitted(
    'export function pikkuScenario<In, Out = unknown>(',
    "return typeof func === 'function' ? { func } : func\n}"
  ) + "return typeof func === 'function' ? { func } : func\n}"

const PRELUDE = `
type StandardSchemaV1 = { readonly '~standard': unknown }
type InferSchemaOutput<S> = S extends { readonly __out?: infer O } ? O : unknown

type ScenarioContext<Out = unknown> = Out extends object
  ? Partial<Out>
  : Record<string, unknown>

type ScenarioWire<Ctx = unknown> = {
  scenario: {
    then: (label: string, step: string, data: unknown) => Promise<unknown>
    context: ScenarioContext<Ctx>
  }
  virtualUsers: { admin: { invoke: (name: string, data: unknown) => Promise<unknown> } }
}

type PikkuFunctionScenario<In = unknown, Out = never, Ctx = Out> = (
  services: unknown,
  data: In,
  wire: ScenarioWire<Ctx>
) => Promise<Out>

type PikkuFunctionConfig<In, Out, _Wires, Func = (...args: any[]) => unknown> = {
  func: Func
  title?: string
  __in?: In
  __out?: Out
}

${lifecycleTypes()}
${hookTypes()}
${genericOverload()}
`

const typeErrors = (body: string): string[] => {
  const dir = mkdtempSync(join(FIXTURE_ROOT, '.scenario-hook-compile-'))
  try {
    const file = join(dir, 'fixture.ts')
    writeFileSync(file, `${PRELUDE}\n${body}`)
    const program = ts.createProgram([file], {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ESNext,
    })
    return ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file?.fileName === file)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('pikkuScenarioHook', () => {
  test('an inline hook needs no annotation and gets a typed wire', () => {
    assert.deepEqual(
      typeErrors(`
        export const cleansUp = pikkuScenarioHook(async (_services, _data, { virtualUsers }) => {
          await virtualUsers.admin.invoke('console:credentialDelete', { name: 'fake-crm' })
        })
      `),
      []
    )
  })

  test('a wire member that does not exist is a compile error', () => {
    const errors = typeErrors(`
      export const cleansUp = pikkuScenarioHook(async (_services, _data, { players }) => {
        void players
      })
    `)
    assert.ok(
      errors.some((e) => e.includes('players')),
      `expected an error naming 'players', got: ${errors.join(' | ')}`
    )
  })

  test('the result satisfies a scenario config hook slot', () => {
    assert.deepEqual(
      typeErrors(`
        const cleansUp = pikkuScenarioHook(async (_services, _data, { virtualUsers }) => {
          void virtualUsers
        })
        declare const takesHook: (hook: PikkuScenarioHook) => void
        takesHook(cleansUp)
      `),
      []
    )
  })

  test('a hook still declares its input when the scenario takes one', () => {
    const errors = typeErrors(`
      export const cleansUp = pikkuScenarioHook<{ name: string }>(
        async (_services, data) => {
          void data.nmae
        }
      )
    `)
    assert.ok(
      errors.some((e) => e.includes('nmae')),
      `expected an error naming 'nmae', got: ${errors.join(' | ')}`
    )
  })

  test('a hook reads the context as a partial of the scenario output', () => {
    // `Partial` is what makes it honest: a run that failed before creating the
    // project has no projectId, so the hook is forced to handle its absence.
    assert.deepEqual(
      typeErrors(`
        export const tearsDown = pikkuScenarioHook<void, { projectId: string }>(
          async (_services, _data, { scenario }) => {
            const id: string | undefined = scenario.context.projectId
            void id
          }
        )
      `),
      []
    )
  })

  test('the context is not a bag — a field outside the output is an error', () => {
    const errors = typeErrors(`
      export const tearsDown = pikkuScenarioHook<void, { projectId: string }>(
        async (_services, _data, { scenario }) => {
          void scenario.context.sandboxId
        }
      )
    `)
    assert.ok(
      errors.some((e) => e.includes('sandboxId')),
      `expected an error naming 'sandboxId', got: ${errors.join(' | ')}`
    )
  })

  test('a scenario declaring no object output still gets a usable context', () => {
    assert.deepEqual(
      typeErrors(`
        export const tearsDown = pikkuScenarioHook(
          async (_services, _data, { scenario }) => {
            scenario.context.projectId = 'p_1'
          }
        )
      `),
      []
    )
  })

  test('the generic pikkuScenario overload accepts skip, before and after', () => {
    assert.deepEqual(
      typeErrors(`
        export const scenario = pikkuScenario<{ name: string }, { id: string }>({
          skip: 'needs a live Stripe account',
          before: async (_services, data) => {
            void data.name
          },
          after: async (_services, _data, { scenario }) => {
            void scenario.context.id
          },
          func: async (_services, data) => ({ id: data.name }),
        })
        void scenario
      `),
      []
    )
  })

  test('the generic overload still rejects a field it does not declare', () => {
    const errors = typeErrors(`
      export const scenario = pikkuScenario<{ name: string }, { id: string }>({
        skepp: 'typo',
        func: async (_services, data) => ({ id: data.name }),
      })
    `)
    assert.ok(
      errors.some((e) => e.includes('skepp')),
      errors.join(' | ')
    )
  })

  test('the lifecycle fields type hooks against the scenario input and output', () => {
    const errors = typeErrors(`
      const config: PikkuScenarioLifecycleConfig<{ name: string }, { id: string }> = {
        skip: 'held out',
        before: async (_services, data) => {
          void data.nmae
        },
      }
      void config
    `)
    assert.ok(
      errors.some((e) => e.includes('nmae')),
      errors.join(' | ')
    )
  })
})
