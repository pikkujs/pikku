import type { HarnessSeverity } from './harness.types.js'

/**
 * What the inspector adds to a gate's function meta. Core's function meta does
 * not declare these: whatever deals with harnesses reads them through this type.
 */
export type HarnessFunctionMeta = {
  /** A `pikkuHarnessGate`. Only a harness engine runs it. */
  harness?: boolean
  /** Gates only: the lowest finding severity that fails the gate. */
  failOn?: HarnessSeverity
  /** Gates only: the paths the gate may change. */
  writes?: string[]
}

/**
 * Whether a function is a harness gate. Gates are left out of the app bootstrap
 * and of every deployed unit.
 */
export const isHarnessFunction = (meta: object | undefined): boolean =>
  (meta as HarnessFunctionMeta | undefined)?.harness === true
