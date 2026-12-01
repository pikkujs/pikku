import type {
  CorePikkuFunctionConfig,
  CorePikkuFunctionHook,
} from '@pikku/core/function'
import type {
  PikkuWorkflowWire,
  WorkflowExpectEventuallyOptions,
  WorkflowExpectErrorOptions,
  WorkflowExpectScoreOptions,
  WorkflowExpectServiceOptions,
} from '@pikku/core/workflow/types'
import type {
  ScenarioStepKind,
  ScenarioStepOptions,
  ScenarioSurface,
} from './scenario-step.types.js'

export type { ScenarioStepMeta } from '@pikku/core/workflow'

export type {
  ScenarioStepPhase,
  ScenarioStepKind,
  ScenarioStepOptions,
  PikkuScenarioStepWire,
  ScenarioEnvironment,
  ScenarioSurface,
  ScenarioSurfaceResolution,
  PikkuBrowserWire,
  ScenarioScreenshotOptions,
  TestIdSelector,
  ScenarioBrowserProvider,
  ScenarioBrowserFailure,
} from './scenario-step.types.js'

export type {
  FeatureMeta,
  FeatureMetaEntry,
  FeaturesMeta,
} from '@pikku/core/workflow'

/**
 * The config fields only a scenario or a scenario step declares. The generated
 * `pikkuScenario` and `pikkuScenarioStep` definers type their configs with
 * these; `CorePikkuFunctionConfig` does not carry them.
 */
export type ScenarioFunctionConfigFields = {
  /**
   * Scenario steps only: which surfaces this step declares a binding for. The
   * runner uses it to pick a binding, decide whether to provision a browser,
   * and report how much of the flow each surface actually covers.
   */
  surfaces?: ScenarioSurface[]
  /** Scenario steps only, and set by the definer rather than by hand: this step needs a virtual user, so the runner injects `wire.virtualUser`. */
  requiresVirtualUser?: boolean
  /**
   * Scenarios only: runs before the scenario body, with the scenario's own
   * signature. Throwing skips the body and fails the run, but `after` still
   * runs.
   */
  before?: CorePikkuFunctionHook
  /**
   * Scenarios only: always runs after the body, in a `finally`. Throwing fails
   * an otherwise-passing run; on an already-failed run it attaches as `cause`
   * and never replaces the original error.
   */
  after?: CorePikkuFunctionHook
  /**
   * Scenarios only: why this scenario is held out of a default run. Reported
   * as skipped rather than quietly omitted; naming it in `--flows` runs it.
   */
  skip?: string
}

/** A function config as a scenario or scenario step declares it. */
export type ScenarioFunctionConfig = CorePikkuFunctionConfig<any, any, any> &
  ScenarioFunctionConfigFields

/**
 * What the inspector adds to a scenario step's function meta, on top of the
 * `scenario` and `scenarioStep` flags core's function meta keeps. Whatever deals with scenarios reads these through this type.
 */
export type ScenarioFunctionMeta = {
  /**
   * Scenario steps only: who acts. Absent means `virtualUser` — the ordinary step,
   * and the only kind that existed before the other two.
   *
   * A `platform` or `addon` step is the app or a third-party system acting, and
   * it must never reach a virtual user's catalogue. That is not tidiness: a
   * virtual user that can invoke "Stripe's webhook arrives" can forge its own
   * payment success, and every finding downstream of that is worthless.
   */
  scenarioStepKind?: ScenarioStepKind
  /**
   * Scenario steps only: which surfaces this step declares a binding for.
   *
   * The reporter derives coverage from this — a `then` with no binding for the
   * surface the run targeted was never actually witnessed there, which is a gap
   * worth counting rather than excusing.
   */
  scenarioStepSurfaces?: ScenarioSurface[]
  /**
   * Scenario steps only: this step runs as a virtual user, so every call site must
   * pass one and the runner injects it as `wire.virtualUser`.
   *
   * Declared by `virtualUser: true`, or implied by a `browser` binding — a window is
   * opened as somebody. Absent on a step with nobody to be: an assertion over
   * what an earlier step returned, or one posting credentials precisely because
   * it must not reuse a virtual user's session.
   */
  scenarioStepRequiresVirtualUser?: boolean
  /** Addon steps only: the addon whose system acts — `wireAddon`'s `name`. */
  scenarioStepAddon?: string
  /** Scenario steps only: the prose a reporter renders, with `{placeholders}` filled from the step's recorded input. */
  scenarioStepTemplate?: string
}

/**
 * A scenario a feature runs: the scenario itself, or the scenario paired with the input it runs with.
 */
export type CoreFeatureScenario =
  | CorePikkuFunctionConfig<any, any, any>
  | { scenario: CorePikkuFunctionConfig<any, any, any>; data: unknown }

/** What `pikkuFeature` takes: a named group of scenarios, with hooks around them. */
export type CoreFeature = {
  name: string
  description?: string
  tags?: string[]
  /**
   * Whether this feature is guide material. Defaults to true: a feature is a
   * page of the user guide unless it says otherwise, so a feature nobody has
   * written about is a gap `pikku scenario guide` reports rather than a page
   * silently missing. Pure plumbing — a wire, a validation layer, a bearer
   * auth handshake — sets it false and stops being a coverage problem.
   */
  document?: boolean
  scenarios: readonly CoreFeatureScenario[]
  before?: CorePikkuFunctionHook
  after?: CorePikkuFunctionHook
}

/**
 * Type signature for scenario.given/when/then - used by inspector.
 *
 * Deliberately mirrors WorkflowWireDoRPC's shape: the target is a string, not
 * an imported symbol, so the extractor reads it as a literal.
 */
export type ScenarioStepInvocation = <TOutput = any, TInput = any>(
  stepName: string,
  stepFunc: string,
  data?: TInput,
  options?: ScenarioStepOptions
) => Promise<TOutput>

/**
 * What a scenario has accumulated so far, shared by its body and its hooks.
 *
 * `Partial` because a scenario can fail at any step: `Out` describes what a
 * *completed* run produces, and the context holds however much of it this run
 * reached.
 *
 * The `0 extends 1 & Out` branch keeps `any` collapsing to `any` rather than to
 * the union of the other two, so a wire typed against `any` stays assignable
 * from every scenario's own context.
 */
export type ScenarioContext<Out = unknown> = 0 extends 1 & Out
  ? any
  : Out extends object
    ? Partial<Out>
    : Record<string, unknown>

/**
 * The workflow wire a scenario body receives: every workflow step, plus the expectation steps and the shared `context`.
 */
export interface PikkuScenarioWire<Out = unknown> extends PikkuWorkflowWire {
  /**
   * Scratch the body writes and the `before`/`after` hooks read. A hook is a
   * separate function and cannot see the body's locals, so this is how teardown
   * learns the ids the body minted.
   *
   * Deliberately *not* a world: it is scoped to one run, and scenario steps
   * cannot reach it. Steps stay pure functions of their declared inputs, so the
   * ladder in the report remains a complete account of what a step saw.
   */
  context: ScenarioContext<Out>

  /**
   * Durable polling step: invoke `rpcName` (as a virtual user when `options.virtualUser`
   * is set) until `predicate` passes or `options.within` elapses.
   */
  expectEventually: <TOutput = any, TInput = any>(
    stepName: string,
    rpcName: string,
    data: TInput,
    predicate: (output: TOutput) => boolean,
    options?: WorkflowExpectEventuallyOptions
  ) => Promise<TOutput>

  /** Error-path step: succeeds only when the RPC throws; returns the message */
  expectError: <TInput = any>(
    stepName: string,
    rpcName: string,
    data: TInput,
    options?: WorkflowExpectErrorOptions
  ) => Promise<string>

  /** Stub-assertion step: asserts `service.method` was called on the target server */
  expectService: (
    stepName: string,
    serviceMethod: string,
    options?: WorkflowExpectServiceOptions
  ) => Promise<void>

  /**
   * Grade-assertion step: runs one declared scorer against a finished agent run
   * and asserts the score. Returns the grade, so a scenario can report the
   * reason a judge gave rather than only that it fell short.
   */
  expectScore: (
    stepName: string,
    runId: string,
    scorerName: string,
    options?: WorkflowExpectScoreOptions
  ) => Promise<{ score: number; reason?: string }>

  /**
   * Run a registered scenario step, as the setup the scenario starts from.
   *
   * Shaped exactly like `do`'s RPC form — `(stepName, target, data, options)` —
   * so the inspector reads the target as a string literal rather than resolving
   * an imported symbol.
   *
   * The generated `TypedScenario` narrows these over `FlattenedScenarioStepMap`.
   */
  given(
    stepName: string,
    stepFunc: string,
    data?: any,
    options?: ScenarioStepOptions
  ): Promise<any>

  /** `when`: the same call as `given`, rendered as the action under test */
  when(
    stepName: string,
    stepFunc: string,
    data?: any,
    options?: ScenarioStepOptions
  ): Promise<any>

  /**
   * `then`: a claim about what the action left behind. Unlike `given`/`when`
   * this is not prose alone — the step's bindings become witnesses, so every
   * declared surface is observed and the observations must agree.
   */
  then(
    stepName: string,
    stepFunc: string,
    data?: any,
    options?: ScenarioStepOptions
  ): Promise<any>

  runScheduledTask: (name: string) => Promise<unknown>
}

export type FeaturePlanEntry = {
  featureId: string
  featureName: string
  scenarioName: string
  data?: unknown
  tags: string[]
}
