// Compiled alone (tsconfig.consumer-type-tests.json) so that nothing else in the
// program loads `@pikku/core/types`: a consumer that reaches `PikkuWire` through the
// function barrel (not `@pikku/core/types`) and anything from `@pikku/test/scenario` must still see the
// `browser` and `scenarioStep` the runtime contributes.
import type { CorePikkuFunction } from '@pikku/core/function'
import type { PikkuBrowserWire } from '@pikku/test/scenario'

type RootWire = Parameters<CorePikkuFunction<void, void>>[2]

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
const assertType = <_T extends true>() => {}

assertType<Equals<RootWire['browser'], PikkuBrowserWire | undefined>>()
assertType<Equals<NonNullable<RootWire['scenarioStep']>['runId'], string>>()
