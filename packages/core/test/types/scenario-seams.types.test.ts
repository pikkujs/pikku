import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { PikkuWire, PikkuWireExtensions } from '../../src/types/index.js'
import type { CorePikkuFunctionConfig } from '../../src/function/index.js'
import type { FunctionMeta } from '../../src/function/function-meta.types.js'

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
const assertType = <_T extends true>() => {}

// Core declares none of the wire keys the scenario runtime owns: `@pikku/test`
// adds them by augmenting `PikkuWireExtensions`.
assertType<Equals<keyof PikkuWireExtensions, never>>()
assertType<
  Equals<Extract<keyof PikkuWire, 'scenarioStep' | 'browser'>, never>
>()

// The scenario slot takes whatever the generated `TypedScenario` supplies, and
// defaults to `any` because generated code constrains against the default wire.
type CustomScenarioSlot = { context: { orderId: string } }
type SlotWire = PikkuWire<
  unknown,
  unknown,
  false,
  never,
  never,
  null,
  never,
  never,
  unknown,
  CustomScenarioSlot
>
assertType<Equals<SlotWire['scenario'], CustomScenarioSlot | undefined>>()
assertType<Equals<PikkuWire['scenario'], any>>()

// The scenario-only config fields are not on the core config.
type CoreConfigKeys = keyof CorePikkuFunctionConfig<any, any>
assertType<
  Equals<
    Extract<
      CoreConfigKeys,
      'before' | 'after' | 'skip' | 'surfaces' | 'requiresVirtualUser'
    >,
    never
  >
>()

// Function meta keeps the three flags core reads, and nothing more of the step fields.
assertType<
  Equals<
    Extract<keyof FunctionMeta, `scenario${string}`>,
    'scenario' | 'scenarioStep'
  >
>()

describe('the scenario seams in core types', () => {
  test('are asserted at compile time by tsconfig.type-tests.json', () => {
    assert.ok(true)
  })
})
