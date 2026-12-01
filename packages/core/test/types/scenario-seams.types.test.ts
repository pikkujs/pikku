import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { PikkuWire, PikkuWireExtensions } from '../../src/types/index.js'
import type { CorePikkuFunctionConfig } from '../../src/function/index.js'
import type { FunctionMeta } from '../../src/function/function-meta.types.js'
import type {
  PikkuBrowserWire,
  PikkuScenarioStepWire,
  ScenarioFunctionConfigFields,
  ScenarioFunctionMeta,
} from '../../src/wirings/workflow/scenario.types.js'

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
const assertType = <_T extends true>() => {}

// The wire keys the scenario runtime owns are declared by augmenting
// `PikkuWireExtensions`, not by core's `PikkuWire`.
assertType<Equals<PikkuWireExtensions['scenarioStep'], PikkuScenarioStepWire>>()
assertType<Equals<PikkuWireExtensions['browser'], PikkuBrowserWire>>()
assertType<
  Equals<PikkuWire['scenarioStep'], PikkuScenarioStepWire | undefined>
>()
assertType<Equals<PikkuWire['browser'], PikkuBrowserWire | undefined>>()

// The scenario slot takes whatever the generated `TypedScenario` supplies.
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

// The scenario-only config fields are not on the core config ...
type CoreConfigKeys = keyof CorePikkuFunctionConfig<any, any>
assertType<
  Equals<Extract<CoreConfigKeys, 'before' | 'after' | 'skip'>, never>
>()
assertType<
  Equals<Extract<CoreConfigKeys, 'surfaces' | 'requiresVirtualUser'>, never>
>()
// ... they are what `ScenarioFunctionConfigFields` adds.
assertType<
  Equals<
    keyof ScenarioFunctionConfigFields,
    'before' | 'after' | 'skip' | 'surfaces' | 'requiresVirtualUser'
  >
>()

// Function meta keeps the three flags core reads, and nothing more of the step fields.
type MetaKeys = keyof FunctionMeta
assertType<
  Equals<
    Extract<MetaKeys, `scenario${string}`>,
    'scenario' | 'scenarioStep' | 'scenarioStepKind'
  >
>()
assertType<
  Equals<
    keyof ScenarioFunctionMeta,
    | 'scenarioStepSurfaces'
    | 'scenarioStepRequiresVirtualUser'
    | 'scenarioStepAddon'
    | 'scenarioStepTemplate'
  >
>()

describe('the scenario seams in core types', () => {
  test('are asserted at compile time by tsconfig.type-tests.json', () => {
    assert.ok(true)
  })
})
