import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { PikkuWire, PikkuWireExtensions } from '@pikku/core/types'
import type { CorePikkuFunctionConfig } from '@pikku/core/function'
import type { FunctionMeta } from '@pikku/core/services'
import type {
  PikkuBrowserWire,
  PikkuScenarioStepWire,
  PikkuScenarioWire,
  ScenarioFunctionConfigFields,
  ScenarioFunctionMeta,
} from '../../src/scenario/scenario.types.js'

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
const assertType = <_T extends true>() => {}

// Importing the scenario runtime is what adds `scenarioStep` and `browser` to
// core's wire: the augmentation lands on `PikkuWireExtensions` through the
// `@pikku/core/types` re-export.
assertType<Equals<PikkuWireExtensions['scenarioStep'], PikkuScenarioStepWire>>()
assertType<Equals<PikkuWireExtensions['browser'], PikkuBrowserWire>>()
assertType<
  Equals<PikkuWire['scenarioStep'], PikkuScenarioStepWire | undefined>
>()
assertType<Equals<PikkuWire['browser'], PikkuBrowserWire | undefined>>()

// A scenario wire fits core's scenario slot.
type ScenarioSlotWire = PikkuWire<
  unknown,
  unknown,
  false,
  never,
  never,
  null,
  never,
  never,
  unknown,
  PikkuScenarioWire<{ orderId: string }>
>
assertType<
  Equals<
    ScenarioSlotWire['scenario'],
    PikkuScenarioWire<{ orderId: string }> | undefined
  >
>()

// What core's config and meta dropped is what this package declares.
assertType<
  Equals<
    keyof ScenarioFunctionConfigFields,
    'before' | 'after' | 'skip' | 'surfaces' | 'requiresVirtualUser'
  >
>()
assertType<
  Equals<
    Extract<
      keyof CorePikkuFunctionConfig<any, any>,
      keyof ScenarioFunctionConfigFields
    >,
    never
  >
>()
assertType<
  Equals<
    keyof ScenarioFunctionMeta,
    | 'scenarioStepSurfaces'
    | 'scenarioStepRequiresVirtualUser'
    | 'scenarioStepKind'
    | 'scenarioStepAddon'
    | 'scenarioStepTemplate'
  >
>()
assertType<
  Equals<Extract<keyof FunctionMeta, keyof ScenarioFunctionMeta>, never>
>()

describe('the wire extensions @pikku/test contributes', () => {
  test('are asserted at compile time by tsconfig.type-tests.json', () => {
    assert.ok(true)
  })
})
