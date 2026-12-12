import type {
  HarnessGateReference,
  HarnessSeverity,
  PikkuHarness,
  PikkuHarnessGate,
  PikkuHarnessGateAgent,
} from './harness.types.js'
import type { PikkuHarnessReference } from './reference.types.js'

const withFailOn =
  (name: string): HarnessGateReference['with'] =>
  ({ failOn }: { failOn: HarnessSeverity }) => ({ name, failOn })

/**
 * A gate decided by code: `func` returns what it found, and the engine fails
 * the gate on any finding at or above `failOn`. Read by the inspector; a
 * harness engine runs it.
 *
 * @experimental
 * @internal
 */
export const pikkuHarnessGate = <Services = any>(config: {
  /** Identifies the gate in a harness's `gates`. Unique per project. */
  name: string
  /** What the gate checks, in one line. */
  description: string
  /** The lowest finding severity that fails the gate. */
  failOn: HarnessSeverity
  /**
   * Paths the gate may change. Defaults to `.pikku/**`. A gate that writes
   * nothing runs beside the other read-only gates; one that writes runs alone.
   */
  writes?: string[]
  /** Rules of this gate's findings a person may waive; the builder never can. */
  waivable?: string[]
  /** Runs only after every other gate passed, one at a time, stopping at the first failure. */
  afterGates?: boolean
  /** Extra runs after the gate could not answer. */
  workflowRetries?: number
  /** Longest one run may take (e.g. '30s', '5m'). */
  workflowTimeout?: string
  /** The check. Returns its findings; an empty list passes. */
  func: PikkuHarnessGate<Services>['func']
}): PikkuHarnessGate<Services> => {
  if (config.afterGates && config.writes?.length)
    throw new Error(
      `Gate ${config.name} runs after the others and cannot declare writes`
    )
  return {
    ...config,
    writes: config.writes ?? (config.afterGates ? [] : ['.pikku/**']),
    with: withFailOn(config.name),
  }
}

/**
 * A gate decided by a model that reads the change with `goal`. Read by the
 * inspector; a harness engine runs it.
 *
 * @experimental
 * @internal
 */
export const pikkuHarnessGateAgent = (config: {
  /** Identifies the gate agent in a harness's `gates`. Unique per project. */
  name: string
  /** What the gate agent checks, in one line. */
  description: string
  /** The model that reviews, as an alias resolved by whoever runs the harness. */
  model: string
  /** What the change must meet, phrased as the goal the reviewer checks. */
  goal: string
  /** The lowest finding severity that fails the gate. */
  failOn: HarnessSeverity
}): PikkuHarnessGateAgent => ({ ...config, with: withFailOn(config.name) })

/**
 * A harness: the agent that builds and the gates its work must pass. Read by
 * the inspector; a harness engine runs it.
 *
 * @experimental
 * @internal
 */
export const pikkuHarness = <GateName extends string = string>(
  config: PikkuHarness<GateName>
): PikkuHarness<GateName> => config

/**
 * A kind of source: how it is gathered, how it is planned from, and how the
 * build is checked against it. A harness runner uses it; the inspector does not
 * read it.
 *
 * @experimental
 * @internal
 */
export const pikkuHarnessReference = <Input = any, Services = any>(
  config: PikkuHarnessReference<Input, Services>
): PikkuHarnessReference<Input, Services> => config

/**
 * A workflow that runs a harness: a run of it is one run of the harness, started
 * with the workflow's input. It has no body. The inspector compiles it to a
 * graph of one call to `runHarness`, which the harness run extension
 * (`harnessRunExtension` in `@pikku/harness/engine`) provides on the run's wire.
 *
 * @experimental
 * @internal
 */
export const pikkuHarnessWorkflowFunc = (config: {
  /** The harness it runs: the `pikkuHarness` constant, or the harness's name. */
  harness: PikkuHarness | string
  title?: string
  description?: string
  tags?: string[]
  /** Reachable through the generated workflow routes. */
  expose?: boolean
  /** `false` needs no session; unset needs one, as for any function. */
  auth?: boolean
}) => ({
  ...config,
  func: async (): Promise<never> => {
    throw new Error(
      'A harness workflow runs from its compiled graph, never as a function'
    )
  },
})
