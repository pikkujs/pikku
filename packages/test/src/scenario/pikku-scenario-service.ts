import { runPikkuFunc } from '@pikku/core/function'
import { runTraceWire } from '@pikku/core/workflow'
import {
  getSingletonServices,
  getCreateWireServices,
  pikkuState,
} from '@pikku/core/state'
import { getDurationInMilliseconds, closeWireServices } from '@pikku/core/utils'
import { PikkuError, addError } from '@pikku/core/errors'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { runScheduledTask } from '@pikku/core/scheduler'
import type { WireExtensionDeclaration } from '@pikku/core/workflow'
import type {
  RunLifecycleContext,
  WorkflowRunEngine,
  WorkflowRunExtension,
} from '@pikku/core/workflow'
import type { VirtualUserClients } from '@pikku/core/services'
import type { ScenarioStepVideoOffset } from './scenario-run.types.js'
import type {
  ScenarioBrowserProvider,
  ScenarioEnvironment,
  ScenarioStepOptions,
  ScenarioStepPhase,
  ScenarioSurface,
} from './scenario-step.types.js'
import { resolveScenarioSurfaces, witnessesAgree } from './scenario-surface.js'
import type {
  PikkuWorkflowWire,
  WorkflowExpectEventuallyOptions,
  WorkflowExpectErrorOptions,
  WorkflowExpectScoreOptions,
  WorkflowExpectServiceOptions,
  WorkflowQueueOptions,
  WorkflowStepOptions,
} from '@pikku/core/workflow/types'
import type {
  PikkuScenarioWire,
  ScenarioFunctionConfig,
} from './scenario.types.js'

type PikkuRawWire = Parameters<WorkflowRunExtension['decorateRunWire']>[0]

/**
 * The retry default for the `expect*` family: none, the same as `given`,
 * `when` and `then` take, and for the same reason — a failed assertion is a
 * result, not a transient fault.
 *
 * Left to the workflow-wide `DEFAULT_STEP_RETRIES` they get six attempts each,
 * which re-runs the RPC behind a failing `expectError`, restarts a whole
 * `expectEventually` poll after it has already spent its own deadline, and
 * lets a live judge re-roll a grade until one lands inside the band. The last
 * of those is how it was found: a judge scored a deliberately useless answer
 * 1, and the scenario went green anyway on the next attempt.
 *
 * A caller that genuinely wants attempts still asks for them.
 */
/** The wire methods a compiled scenario may call: the scenario API. */
const SCENARIO_WIRE_METHODS = [
  'do',
  'given',
  'when',
  'then',
  'expectEventually',
  'expectError',
  'expectService',
  'expectScore',
  'runScheduledTask',
  'setContext',
] as const

/** Where each wire method a compiled scenario calls takes its options. */
const OPTIONS_AT: Record<string, number> = {
  do: 3,
  given: 3,
  when: 3,
  then: 3,
  expectEventually: 4,
  expectError: 3,
  expectService: 2,
  expectScore: 3,
}

const FORBIDDEN_CONTEXT_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
])

/** Sets `path` on the context. A path through a missing value throws, as `scenario.context.a.b = x` did. */
export const writeContext = (
  context: Record<string, unknown>,
  path: string[],
  value: unknown
): void => {
  const forbidden = path.find((key) => FORBIDDEN_CONTEXT_KEYS.has(key))
  if (forbidden !== undefined) {
    throw new TypeError(`The context key '${forbidden}' is not allowed`)
  }
  let cursor: Record<string, unknown> = context
  path.slice(0, -1).forEach((key, i) => {
    const next = cursor[key]
    if (next === null || next === undefined) {
      throw new TypeError(
        `Cannot set properties of ${next} (setting '${path[i + 1]}')`
      )
    }
    cursor = next as Record<string, unknown>
  })
  cursor[path[path.length - 1]!] = value
}

const assertionStep = <T extends WorkflowStepOptions>(
  options?: T
): T & { retries: number } =>
  ({ ...options, retries: options?.retries ?? 0 }) as T & { retries: number }

export {
  addFeature,
  getFeatures,
  resetFeatures,
  resolveFeatureScenarios,
} from './feature.js'
export type {
  CoreFeature,
  CoreFeatureScenario,
  FeatureMeta,
  FeaturesMeta,
  PikkuBrowserWire,
  PikkuScenarioWire,
  ScenarioBrowserFailure,
  ScenarioBrowserProvider,
  ScenarioEnvironment,
  ScenarioFunctionConfig,
  ScenarioFunctionConfigFields,
  ScenarioFunctionMeta,
  ScenarioStepKind,
  ScenarioStepMeta,
  ScenarioStepOptions,
  ScenarioScreenshotOptions,
  ScenarioStepPhase,
  ScenarioSurface,
  TestIdSelector,
} from './scenario.types.js'
export type {
  ScenarioArtifact,
  ScenarioFailureDetail,
  ScenarioResult,
  ScenarioRunRecord,
  ScenarioRunReport,
  ScenarioRunSelection,
  ScenarioRunStatus,
  ScenarioRunStore,
  ScenarioRunSummary,
  ScenarioRunVersion,
  ScenarioStepRow,
  ScenarioStepVideoOffset,
} from './scenario-run.types.js'
export { SCENARIO_SURFACES } from './scenario-step.types.js'

// Which of a step's bindings run: one for an action, every witness for a `then`
export { resolveScenarioSurfaces } from './scenario-surface.js'

export { pollUntil, type PollOptions } from './scenario-poll.js'
export { postScenarioJson, type ScenarioJsonRequest } from './scenario-http.js'
export { composeStepProse, renderStepTemplate } from './scenario-prose.js'

export { requireScenarioEnv } from './scenario-step-guards.js'

/**
 * A workflow service with the scenario capability attached — the two lines
 * `pikku scenario run` needs, in one call so no caller has to remember that the
 * capability is installed rather than inherited.
 *
 * The in-memory service is the right engine because a scenario run is a single
 * external process driving a deployed app over its real transport: there is
 * nothing to persist and no second worker to resume it.
 */
export const createScenarioRunner = (
  options: WorkflowQueueOptions = {}
): {
  workflowService: InMemoryWorkflowService
  scenarioService: PikkuScenarioService
} => {
  const workflowService = new InMemoryWorkflowService(options)
  const scenarioService = workflowService.addRunExtension(
    (engine) => new PikkuScenarioService(engine)
  )
  return { workflowService, scenarioService }
}

/**
 * A scenario lifecycle callback, erased to its runtime shape. The typed form a
 * project writes against lives on the generated `pikkuScenario` config; by the
 * time the service reaches it, it is just a function taking the same three
 * arguments the scenario body takes.
 */
type ScenarioHook = (
  services: any,
  data: any,
  wire: PikkuRawWire
) => Promise<void> | void

/**
 * Everything a scenario step needs from the wire that created it. Passed as a
 * bundle so `given`/`when`/`then` stay one-liners.
 */
interface ScenarioStepContext {
  runId: string
  workflowName: string
  addonNamespace?: string | null
  workflowWire: PikkuScenarioWire
  rpcService: any
}

/**
 * A scenario step was called with a target that is not a string. The inspector
 * reads the target as a literal, so a symbol or an expression never resolves.
 */
export class ScenarioStepNameNotString extends PikkuError {
  constructor(stepFunc: unknown) {
    super(`Scenario step target must be a string. Received: ${typeof stepFunc}`)
  }
}
addError(ScenarioStepNameNotString, {
  status: 500,
  message: 'A scenario step target must be a string literal.',
})

/**
 * A scenario's `before` or `after` hook threw. The original error is kept as
 * the `cause` so the failure that actually happened is never lost behind the
 * label saying which phase it happened in.
 */
export class ScenarioHookError extends PikkuError {
  constructor(
    public readonly scenarioName: string,
    public readonly phase: 'before' | 'after',
    cause: unknown
  ) {
    super(
      `Scenario '${scenarioName}' ${phase} hook failed: ${
        cause instanceof Error ? cause.message : String(cause)
      }`
    )
    this.cause = cause
  }
}
addError(ScenarioHookError, {
  status: 500,
  message: 'A scenario lifecycle hook failed.',
})

/**
 * Two witnesses of the same `then` disagreed.
 *
 * This is the failure the whole additive-witness design exists to produce: the
 * system of record is right and the surface the virtual user was looking at is not, or
 * the other way round. Both observations go in the message, because either one
 * alone reads as a passing assertion.
 */
export class ScenarioWitnessDisagreement extends PikkuError {
  constructor(
    public readonly stepFunc: string,
    public readonly expected: { surface: ScenarioSurface; observed: unknown },
    public readonly actual: { surface: ScenarioSurface; observed: unknown }
  ) {
    super(
      `Scenario step '${stepFunc}' observed different things on different surfaces — ` +
        `${expected.surface}: ${JSON.stringify(expected.observed)}, ` +
        `${actual.surface}: ${JSON.stringify(actual.observed)}.`
    )
  }
}
addError(ScenarioWitnessDisagreement, {
  status: 500,
  message: 'Two surfaces disagreed about what happened.',
})

/**
 * A step resolved to its browser binding but nothing can provide a browser.
 */
export class ScenarioBrowserUnavailable extends PikkuError {
  constructor(public readonly stepFunc: string) {
    super(
      `[scenario] step '${stepFunc}' resolved to its browser binding but no browser provider is registered. ` +
        `Install @pikku/playwright and register its provider, or run with --run default to take the server-side path.`
    )
  }
}
addError(ScenarioBrowserUnavailable, {
  status: 500,
  message: 'No browser provider is registered.',
})

/**
 * A step that is driven by a virtual user was dispatched without one.
 *
 * Raised before the body runs rather than partway through it: the step declared
 * that it needs a virtual user — by having a `browser` binding, which cannot be
 * provisioned without a window to open, or by `virtualUser: true` — so a call site
 * that omits one is a mistake at the call site.
 */
export class ScenarioVirtualUserRequired extends PikkuError {
  constructor(public readonly stepFunc: string) {
    super(
      `[scenario] step '${stepFunc}' is driven by a virtual user but was called without a virtual user. ` +
        `Pass { virtualUser: virtualUsers.<name> } so it runs as that virtual user.`
    )
  }
}
addError(ScenarioVirtualUserRequired, {
  status: 500,
  message: 'This step needs a virtual user.',
})

/**
 * A step declares no binding the run can execute.
 *
 * Reached when a step has no `default` and the run targets a surface it does not
 * implement — an action step with nothing to run is a broken ladder, not a
 * coverage gap. (A `then` that ran somewhere, just not on the run surface, is
 * the coverage gap; it is reported rather than thrown. See
 * {@link ScenarioNoWitness} for one that ran nowhere.)
 *
 * A strict run also throws it for a step that *could* fall back, because there
 * the fallback is the thing being refused.
 */
export class ScenarioNoSurfaceBinding extends PikkuError {
  constructor(
    public readonly stepFunc: string,
    public readonly declared: ScenarioSurface[],
    public readonly runSurface: ScenarioSurface
  ) {
    const declares = `(declares: ${declared.join(', ') || 'nothing'})`
    super(
      declared.includes('default')
        ? `[scenario] step '${stepFunc}' has no binding for '${runSurface}' and a strict run will not let it ` +
            `fall back to 'default' ${declares}. Add a '${runSurface}' binding, or drop --strict.`
        : `[scenario] step '${stepFunc}' declares no binding for '${runSurface}' and no 'default' to fall back to ` +
            `${declares}.`
    )
  }
}
addError(ScenarioNoSurfaceBinding, {
  status: 500,
  message: 'Step has no runnable binding for this surface.',
})

/**
 * An assertion had no witness this run could execute.
 *
 * Distinct from an unwitnessed `then`, which ran server-side and merely did not
 * look at the surface its prose claims. This one ran nowhere: without the throw
 * the step returns `undefined` and renders as a tick, reporting a pass for
 * something nobody checked. That is the exact failure the phase exists to
 * prevent, so it is fatal regardless of `--strict`.
 */
export class ScenarioNoWitness extends PikkuError {
  constructor(
    public readonly stepFunc: string,
    public readonly declared: ScenarioSurface[],
    public readonly runSurface: ScenarioSurface
  ) {
    super(
      `[scenario] assertion '${stepFunc}' has no witness to run on '${runSurface}' ` +
        `(declares: ${declared.join(', ') || 'nothing'}). Add a 'default' witness so the ` +
        `assertion is checked server-side even when the surface cannot check it.`
    )
  }
}
addError(ScenarioNoWitness, {
  status: 500,
  message: 'Assertion has no witness for this surface.',
})

/**
 * An assertion ran, but not on the surface the run targets.
 *
 * The sibling of {@link ScenarioNoWitness}: that one checked nothing anywhere,
 * this one checked the system of record while the prose claims the virtual user saw it
 * on the page. Ordinary runs count it as a coverage gap; a strict run refuses
 * it, because a flow that cannot be observed end to end on the run surface is
 * not a flow that surface can be documented from.
 */
export class ScenarioUnwitnessedAssertion extends PikkuError {
  constructor(
    public readonly stepFunc: string,
    public readonly declared: ScenarioSurface[],
    public readonly runSurface: ScenarioSurface,
    public readonly witnessedOn: ScenarioSurface[]
  ) {
    super(
      `[scenario] assertion '${stepFunc}' was checked on ${witnessedOn.join(', ')}, not on '${runSurface}'. ` +
        `It held there — but nothing looked at '${runSurface}', which is what the step's prose claims the virtual user saw. ` +
        `Add a '${runSurface}' witness (declares: ${declared.join(', ') || 'nothing'}), or drop --strict.`
    )
  }
}
addError(ScenarioUnwitnessedAssertion, {
  status: 500,
  message: 'Assertion was checked, but not on the run surface.',
})

/**
 * The scenario capability, layered onto a workflow service rather than being
 * one.
 *
 * Every scenario affordance — steps, virtual users, lifecycle hooks, the browser
 * provider, the assertion wire members — lives here rather than on
 * `PikkuWorkflowService`, because a bundler drops an unused *module* but never
 * an unused class member: anything declared on the workflow service ships in
 * every server built on Pikku, along with everything it imports. Scenarios only
 * ever run from `pikku scenario run`, so the whole surface stays behind an
 * import only that runner makes.
 *
 * It is not a workflow service because a scenario is not a different kind of
 * run — it is the same durable run with a step vocabulary on top. What it
 * needs from the engine it gets through the narrow `WorkflowRunEngine` handle,
 * which is why recording a step never became public API.
 *
 * ```ts
 * const workflowService = new InMemoryWorkflowService()
 * const scenarioService = workflowService.addRunExtension(
 *   (engine) => new PikkuScenarioService(engine)
 * )
 * ```
 */
export class PikkuScenarioService implements WorkflowRunExtension {
  // Scenario virtual users per run: live authenticated clients (cookie jars) are
  // process-local by nature, so they ride this map, never the persisted wire.
  private runVirtualUsers = new Map<string, VirtualUserClients>()
  // What each run has accumulated so far — process-local like the virtual users above,
  // so the body and its hooks share one object rather than reading it back off
  // the persisted wire.
  private runContexts = new Map<string, Record<string, unknown>>()
  // Where each browser step landed in its virtual user's recording, per run. Held
  // apart from the run context because the runner reads it once the run has
  // ended, which is exactly when `detachRunContext` has cleared that.
  private runVideoOffsets = new Map<
    string,
    Map<string, ScenarioStepVideoOffset[]>
  >()
  private scenarioBrowserProvider?: ScenarioBrowserProvider
  private scenarioEnvironment?: ScenarioEnvironment
  private runSurface: ScenarioSurface = 'default'
  private strictSurface = false

  constructor(private readonly engine: WorkflowRunEngine) {}

  /**
   * The surface every virtual user drives the system through for this run, set once by
   * the runner from `--run`. `default` is the server-side path — the fast suite.
   *
   * `strict` removes both routes off that surface: an action may not fall back
   * to its `default` binding, and a `then` may not be witnessed anywhere else.
   * It is what lets a run stand as evidence of the whole flow on one surface,
   * which is what generating documentation from a run requires. On a `default`
   * run it changes nothing, because nothing there can fall back.
   */
  public setRunSurface(surface: ScenarioSurface, strict = false) {
    this.runSurface = surface
    this.strictSurface = strict
  }

  public getRunSurface(): ScenarioSurface {
    return this.runSurface
  }

  public isStrictSurface(): boolean {
    return this.strictSurface
  }

  /**
   * Registered by `@pikku/playwright` (or any other driver) before a scenario
   * runs. Absent means browser steps cannot run, which the CLI checks up front
   * so a run fails fast rather than mid-flow.
   */
  public setScenarioBrowserProvider(
    provider: ScenarioBrowserProvider | undefined
  ) {
    this.scenarioBrowserProvider = provider
  }

  public getScenarioBrowserProvider(): ScenarioBrowserProvider | undefined {
    return this.scenarioBrowserProvider
  }

  /**
   * The environment scenario steps run against, set once by the runner. It is
   * per-service rather than per-run because a runner process targets exactly
   * one environment for every scenario it executes.
   */
  public setScenarioEnvironment(env: ScenarioEnvironment | undefined) {
    this.scenarioEnvironment = env
  }

  public getScenarioEnvironment(): ScenarioEnvironment | undefined {
    return this.scenarioEnvironment
  }

  /**
   * Where each of a run's browser steps fell in its virtual user's video, keyed by the
   * durable step name, handed over and forgotten in one call.
   *
   * Taken rather than read because the runner joins these onto the step rows
   * after the run has finished — which is past the point anything else would
   * clear them, and the only moment they are still wanted.
   */
  public takeStepVideoOffsets(
    runId: string
  ): Map<string, ScenarioStepVideoOffset[]> {
    const offsets = this.runVideoOffsets.get(runId)
    this.runVideoOffsets.delete(runId)
    return offsets ?? new Map()
  }

  /** Where a step starting now falls in this virtual user's recording, if anywhere. */
  private videoOffsetFor(virtualUser: string): number | undefined {
    const provider = this.scenarioBrowserProvider
    if (provider?.markVideoStep) {
      return provider.markVideoStep(virtualUser)
    }
    const startedAt = provider?.videoStartedAt?.(virtualUser)
    return startedAt === undefined
      ? undefined
      : Math.max(0, Date.now() - startedAt)
  }

  /**
   * Stamp where a step began inside one virtual user's recording.
   *
   * First write per virtual user wins: a `then` step runs once per witness, and the
   * moment the reader wants is when the sentence started, not when its last
   * witness got around to the browser.
   */
  private recordVideoOffset(
    runId: string,
    stepName: string,
    virtualUser: string,
    offsetMs: number
  ): void {
    let byStep = this.runVideoOffsets.get(runId)
    if (!byStep) {
      byStep = new Map()
      this.runVideoOffsets.set(runId, byStep)
    }
    const offsets = byStep.get(stepName) ?? []
    if (offsets.some((offset) => offset.virtualUser === virtualUser)) {
      return
    }
    offsets.push({ virtualUser, offsetMs })
    byStep.set(stepName, offsets)
  }

  public async attachRunContext(
    runId: string,
    workflowMeta: any,
    options?: { virtualUsers?: VirtualUserClients }
  ): Promise<void> {
    const virtualUsers =
      options?.virtualUsers ??
      (workflowMeta.source === 'scenario'
        ? await this.resolveVirtualUsers()
        : undefined)
    if (virtualUsers) {
      this.runVirtualUsers.set(runId, virtualUsers)
    }
    if (workflowMeta.source === 'scenario') {
      this.runContexts.set(runId, {})
    }
  }

  public detachRunContext(runId: string): void {
    this.runVirtualUsers.delete(runId)
    this.runContexts.delete(runId)
  }

  /**
   * What the run has accumulated.
   *
   * Undefined only for a run whose wire was never decorated — decoration calls
   * `contextForRun` unconditionally, so a plain workflow that has reached a
   * step holds an empty context rather than none.
   */
  public getRunContext(runId: string): Record<string, unknown> | undefined {
    return this.runContexts.get(runId)
  }

  /**
   * The run's context, created on demand because the wire is also built on
   * paths that skip `attachRunContext`.
   */
  private contextForRun(runId: string): Record<string, unknown> {
    let runContext = this.runContexts.get(runId)
    if (!runContext) {
      runContext = {}
      this.runContexts.set(runId, runContext)
    }
    return runContext
  }

  public decorateRunWire(
    wire: PikkuRawWire,
    context: {
      runId: string
      workflowMeta: any
      workflowWire: PikkuWorkflowWire
    }
  ): void {
    wire.scenario =
      context.workflowMeta?.source === 'scenario'
        ? (context.workflowWire as PikkuScenarioWire)
        : undefined
    wire.virtualUsers = this.runVirtualUsers.get(context.runId)
  }

  public async onBeforeRunFunc(context: RunLifecycleContext): Promise<void> {
    const hooks = this.scenarioHooks(context)
    if (!hooks?.before) return
    await this.runScenarioHook(
      'before',
      context.workflowMeta.name,
      hooks.before,
      context.wire,
      context.run.input,
      context.packageName
    )
  }

  public async onAfterRunFunc(
    context: RunLifecycleContext,
    outcome: 'completed' | 'failed' | 'interrupted',
    failure: unknown
  ): Promise<void> {
    if (outcome === 'interrupted') return
    const hooks = this.scenarioHooks(context)
    if (!hooks?.after) return

    const { runId, run, workflowMeta } = context
    try {
      await this.runScenarioHook(
        'after',
        workflowMeta.name,
        hooks.after,
        context.wire,
        run.input,
        context.packageName
      )
    } catch (hookError: any) {
      if (outcome === 'failed') {
        // The scenario already failed for its own reason; a teardown failure is
        // diagnostic context, never the headline.
        if (failure instanceof Error && failure.cause === undefined) {
          failure.cause = hookError
        }
        getSingletonServices()?.logger.error(
          `Scenario ${workflowMeta.name} (run ${runId}) failed, and its after hook also failed:`,
          hookError
        )
      } else {
        await this.engine.updateRunStatus(runId, 'failed', undefined, {
          message: hookError.message,
          stack: hookError.stack,
          code: hookError.code,
        })
        await this.engine.onChildWorkflowFailed(run, hookError)
        throw hookError
      }
    }
  }

  /**
   * Hooks are a scenario affordance only: a plain workflow is durable and
   * resumable, so a callback that reruns on every replay has no honest meaning
   * there.
   */
  private scenarioHooks(
    context: RunLifecycleContext
  ): { before?: ScenarioHook; after?: ScenarioHook } | undefined {
    return context.workflowMeta.source === 'scenario'
      ? (context.workflow.func as {
          before?: ScenarioHook
          after?: ScenarioHook
        })
      : undefined
  }

  /**
   * Run a scenario `before`/`after` hook.
   *
   * A hook is not a pikku function: it has no id, no meta and no schema, so it
   * cannot go through `runPikkuFunc` and the runner records nothing for it. It
   * gets exactly what the scenario body gets — the same wire (so `virtualUsers` is
   * how it reaches the app), and singleton services composed with this
   * invocation's wire services — and nothing else.
   */
  private async runScenarioHook(
    phase: 'before' | 'after',
    scenarioName: string,
    hook: ScenarioHook,
    wire: PikkuRawWire,
    data: unknown,
    packageName: string | null
  ): Promise<void> {
    const singletonServices = getSingletonServices()!
    let createWireServices = getCreateWireServices()
    if (packageName) {
      const factories = pikkuState(packageName, 'package', 'factories')
      if (factories?.createWireServices) {
        createWireServices = factories.createWireServices
      }
    }

    let wireServices: Record<string, unknown> | undefined
    try {
      wireServices = (await createWireServices?.(singletonServices, wire)) as
        Record<string, unknown> | undefined
      const services =
        wireServices && Object.keys(wireServices).length > 0
          ? { ...singletonServices, ...wireServices }
          : singletonServices
      await hook(services, data, wire)
    } catch (error) {
      throw new ScenarioHookError(scenarioName, phase, error)
    } finally {
      if (wireServices && Object.keys(wireServices).length > 0) {
        await closeWireServices(singletonServices.logger, wireServices)
      }
    }
  }

  /**
   * Build HTTP scenario virtual users for a run started without them; undefined when
   * the app has no auth service or the API URL is missing.
   *
   * The virtual user client is imported lazily so that even a runner bundle only pays
   * for the AI virtual user conversation loop it pulls in when a scenario actually
   * signs a virtual user in.
   */
  public async resolveVirtualUsers(): Promise<VirtualUserClients | undefined> {
    const services = getSingletonServices()
    const variables = services?.variables
    const metaService = services?.metaService
    if (!variables || !metaService) {
      return undefined
    }
    const auth = await services?.auth?.()
    const apiUrl = await variables.get('API_URL')
    if (!auth || !apiUrl) {
      services?.logger?.warn(
        'A scenario was started without virtual users but the auth service / API_URL is not configured — running without them.'
      )
      return undefined
    }
    const virtualUsers = await metaService.getVirtualUsersMeta()
    if (!virtualUsers || Object.keys(virtualUsers).length === 0) {
      return undefined
    }
    const rpcPath = (await variables.get('SCENARIO_RPC_PATH')) ?? '/rpc'
    // A run started outside the CLI still targets an environment — its own.
    this.scenarioEnvironment ??= {
      apiUrl,
      appUrl: (await variables.get('APP_URL')) ?? undefined,
    }
    const { createHttpVirtualUsers, inProcessSignIn } =
      await import('@pikku/core/virtual-user')
    return createHttpVirtualUsers({
      apiUrl,
      signIn: inProcessSignIn(auth),
      virtualUsers,
      rpcPath,
    })
  }

  public decorateWorkflowWire(
    wire: PikkuWorkflowWire,
    context: {
      name: string
      runId: string
      rpcService: any
      addonNamespace?: string | null
      workflowMeta?: { source?: string } | null
    }
  ): WireExtensionDeclaration | void {
    // Only a scenario's wire carries the scenario API; a workflow's stays a
    // workflow's.
    if (context.workflowMeta?.source !== 'scenario') return
    const { name, runId, rpcService, addonNamespace } = context
    const workflowWire = wire as PikkuScenarioWire
    const scenarioStepContext = (): ScenarioStepContext => ({
      runId,
      workflowName: name,
      addonNamespace,
      workflowWire,
      rpcService,
    })
    Object.assign(workflowWire, {
      context: this.contextForRun(runId),

      // Durable polling step: invoke an RPC (as a virtual user when options.as is
      // set) until the predicate passes or `within` elapses. The whole poll is
      // ONE recorded step, so replay returns the cached outcome.
      expectEventually: async (
        stepName: string,
        rpcName: string,
        data: any,
        predicate: (output: any) => boolean,
        options?: WorkflowExpectEventuallyOptions
      ) => {
        this.engine.verifyStepName(stepName)
        const resolvedRpcName =
          addonNamespace && !rpcName.includes(':')
            ? `${addonNamespace}:${rpcName}`
            : rpcName
        const within = getDurationInMilliseconds(options?.within ?? '30s')
        const interval = getDurationInMilliseconds(options?.interval ?? '1s')
        return await this.engine.inlineStep(
          runId,
          stepName,
          async () => {
            const deadline = Date.now() + within
            let last: any
            while (true) {
              last = options?.virtualUser
                ? await options.virtualUser.invoke(resolvedRpcName, data)
                : await rpcService.rpcWithWire(resolvedRpcName, data, {})
              if (predicate(last)) return last
              if (Date.now() + interval > deadline) {
                throw new Error(
                  `[workflow] expectEventually '${stepName}' ('${resolvedRpcName}'` +
                    `${options?.virtualUser ? ` as '${options.virtualUser.name}'` : ''}) did not pass within ${within}ms; ` +
                    `last result: ${JSON.stringify(last)?.slice(0, 300)}`
                )
              }
              await new Promise((resolve) => setTimeout(resolve, interval))
            }
          },
          assertionStep(options)
        )
      },

      expectError: async (
        stepName: string,
        rpcName: string,
        data: any,
        options?: WorkflowExpectErrorOptions
      ) => {
        this.engine.verifyStepName(stepName)
        const resolvedRpcName =
          addonNamespace && !rpcName.includes(':')
            ? `${addonNamespace}:${rpcName}`
            : rpcName
        return await this.engine.inlineStep(
          runId,
          stepName,
          async () => {
            let result: any
            try {
              result = options?.virtualUser
                ? await options.virtualUser.invoke(resolvedRpcName, data)
                : await rpcService.rpcWithWire(resolvedRpcName, data, {})
            } catch (e: any) {
              const message = e?.message ?? String(e)
              if (options?.matches) {
                const matched =
                  typeof options.matches === 'string'
                    ? message.includes(options.matches)
                    : options.matches.test(message)
                if (!matched) {
                  throw new Error(
                    `[workflow] expectError '${stepName}' ('${resolvedRpcName}') threw, but the message did not match ${options.matches}: ${message}`
                  )
                }
              }
              return message
            }
            throw new Error(
              `[workflow] expectError '${stepName}' ('${resolvedRpcName}') expected an error but the call succeeded: ${JSON.stringify(result)?.slice(0, 300)}`
            )
          },
          assertionStep(options)
        )
      },

      expectService: async (
        stepName: string,
        serviceMethod: string,
        options?: WorkflowExpectServiceOptions
      ) => {
        this.engine.verifyStepName(stepName)
        const [service, method] = serviceMethod.split('.')
        if (!service || !method) {
          throw new Error(
            `[workflow] expectService '${stepName}' needs 'service.method', got '${serviceMethod}'`
          )
        }
        await this.engine.inlineStep(
          runId,
          stepName,
          async () => {
            const rpcName = 'pikkuScenarioGetStubCalls'
            const calls: Array<{
              service: string
              method: string
              args: unknown[]
            }> = options?.virtualUser
              ? await options.virtualUser.invoke(rpcName, { service })
              : await rpcService.rpcWithWire(rpcName, { service }, {})
            const matching = (calls ?? []).filter(
              (c) =>
                c.service === service &&
                c.method === method &&
                (options?.calledWith === undefined ||
                  JSON.stringify(c.args?.[0]) ===
                    JSON.stringify(options.calledWith))
            )
            const expected = options?.times
            const ok =
              expected === undefined
                ? matching.length > 0
                : matching.length === expected
            if (!ok) {
              const seen =
                (calls ?? [])
                  .map(
                    (c) =>
                      `${c.service}.${c.method}(${JSON.stringify(c.args?.[0])?.slice(0, 120) ?? ''})`
                  )
                  .join('\n  ') || '(none)'
              throw new Error(
                `[workflow] expectService '${stepName}' expected ${expected ?? 'at least one'} call(s) to '${serviceMethod}'` +
                  `${options?.calledWith !== undefined ? ` with ${JSON.stringify(options.calledWith)}` : ''}, found ${matching.length}. Recorded:\n  ${seen}`
              )
            }
          },
          assertionStep(options)
        )
      },

      expectScore: async (
        stepName: string,
        agentRunId: string,
        scorerName: string,
        options?: WorkflowExpectScoreOptions
      ) => {
        this.engine.verifyStepName(stepName)
        return await this.engine.inlineStep(
          runId,
          stepName,
          async () => {
            const rpcName = 'pikkuScenarioGradeRun'
            const data = {
              runId: agentRunId,
              scorer: scorerName,
              ...(options?.reference !== undefined
                ? { reference: options.reference }
                : {}),
            }
            const grade: { score: number; reason?: string } =
              options?.virtualUser
                ? await options.virtualUser.invoke(rpcName, data)
                : await rpcService.rpcWithWire(rpcName, data, {})

            // A scorer that graded is a scorer that answered, so an unstated
            // bound still fails a zero rather than passing anything at all.
            const atLeast = options?.atLeast ?? 0.5
            const failed =
              grade.score < atLeast ||
              (options?.atMost !== undefined && grade.score > options.atMost)
            if (failed) {
              const bound =
                options?.atMost !== undefined
                  ? `between ${atLeast} and ${options.atMost}`
                  : `at least ${atLeast}`
              throw new Error(
                `[workflow] expectScore '${stepName}' expected '${scorerName}' to grade run ${agentRunId} ${bound}, got ${grade.score}` +
                  `${grade.reason ? `: ${grade.reason}` : ''}`
              )
            }
            return grade
          },
          assertionStep(options)
        )
      },

      // knowledge: decisions/scenario-given-and-when-are-sugar-but-then-is-not.md
      given: (stepName, stepFunc, data, options) =>
        this.scenarioStep(
          'given',
          scenarioStepContext(),
          stepName,
          stepFunc,
          data,
          options
        ),
      when: (stepName, stepFunc, data, options) =>
        this.scenarioStep(
          'when',
          scenarioStepContext(),
          stepName,
          stepFunc,
          data,
          options
        ),
      then: (stepName, stepFunc, data, options) =>
        this.scenarioStep(
          'then',
          scenarioStepContext(),
          stepName,
          stepFunc,
          data,
          options
        ),

      // One recorded step, like given/when/then: a resumed run replays its
      // result instead of firing the task again.
      runScheduledTask: async (taskName: string) => {
        const stepName = `Run scheduled task ${taskName}`
        this.engine.verifyStepName(stepName)
        await this.engine.inlineStep(
          runId,
          stepName,
          async () => {
            await runScheduledTask({ name: taskName })
          },
          assertionStep()
        )
      },

      /**
       * `scenario.context.<path> = value`, as a compiled scenario makes it.
       * Throws where the body threw: through a value that is not there.
       */
      setContext: (path: string[], value: unknown) => {
        writeContext(this.contextForRun(runId), path, value)
      },
    } satisfies Omit<PikkuScenarioWire, keyof PikkuWorkflowWire | 'context'> & {
      context: unknown
      setContext: (path: string[], value: unknown) => void
    })

    // What a compiled scenario reads of the run through its wire: `virtualUsers`.
    Object.defineProperty(workflowWire, 'virtualUsers', {
      get: () => this.runVirtualUsers.get(runId),
      enumerable: false,
      configurable: true,
    })

    // A compiled scenario names its virtual user (`{ virtualUser: 'shopper' }`);
    // the run holds the clients. Retries stay each method's own: given, when,
    // then and the expectations default to none, `do` keeps the engine's.
    for (const [method, optionsAt] of Object.entries(OPTIONS_AT)) {
      const inner = (workflowWire as any)[method] as (
        ...args: unknown[]
      ) => unknown
      ;(workflowWire as any)[method] = (...args: unknown[]) => {
        if (method === 'do' && typeof args[1] === 'string') {
          const target = args[1]
          const colon = target.indexOf(':')
          const namespace = colon < 0 ? addonNamespace : target.slice(0, colon)
          const addon =
            namespace && pikkuState(null, 'addons', 'packages').get(namespace)
          const localName =
            addon && colon >= 0 ? target.slice(colon + 1) : target
          const packageName = addon
            ? addon.package
            : colon < 0
              ? (addonNamespace ?? null)
              : null
          if (
            pikkuState(packageName, 'function', 'meta')[localName]?.scenarioStep
          ) {
            throw new Error(
              `scenario.do expects an RPC. '${target}' is a registered scenario step. Use scenario.given, scenario.when or scenario.then instead.`
            )
          }
        }
        const options = args[optionsAt] as { virtualUser?: unknown } | undefined
        if (typeof options?.virtualUser === 'string') {
          args[optionsAt] = {
            ...options,
            virtualUser: this.requireVirtualUser(
              runId,
              name,
              String(args[0]),
              options.virtualUser
            ),
          }
        }
        return inner.apply(workflowWire, args)
      }
    }

    return {
      methods: [...SCENARIO_WIRE_METHODS],
      readable: ['virtualUsers'],
    }
  }

  /** The virtual user a run was given under `userName`, or a clear refusal. */
  private requireVirtualUser(
    runId: string,
    workflowName: string,
    stepName: string,
    userName: string
  ): VirtualUserClients[string] {
    const virtualUser = this.runVirtualUsers.get(runId)?.[userName]
    if (!virtualUser) {
      throw new Error(
        `Scenario '${workflowName}' runs '${stepName}' as virtual user '${userName}', which this run was not given. Run it with \`pikku scenario run <environment>\` and a virtual user of that name.`
      )
    }
    return virtualUser
  }

  private async scenarioStep(
    phase: ScenarioStepPhase,
    context: ScenarioStepContext,
    stepName: string,
    stepFunc: string,
    data?: any,
    options?: ScenarioStepOptions
  ): Promise<any> {
    const { runId, workflowName, addonNamespace, workflowWire } = context
    // Also the guard for `then` being a wire member: an accidental
    // `await scenario` calls it with a resolve function, which lands here as a
    // loud, named error instead of a silent hang.
    this.engine.verifyStepName(stepName)
    if (typeof stepFunc !== 'string') {
      throw new ScenarioStepNameNotString(stepFunc)
    }

    const packageName =
      addonNamespace && !stepFunc.includes(':') ? addonNamespace : null
    const resolvedStepFunc =
      addonNamespace && !stepFunc.includes(':')
        ? `${addonNamespace}:${stepFunc}`
        : stepFunc

    const virtualUser = options?.virtualUser as
      VirtualUserClients[string] | undefined
    const description =
      options?.description ??
      this.scenarioStepDescription(packageName, resolvedStepFunc) ??
      stepName

    if (
      !virtualUser &&
      this.requiresVirtualUser(packageName, resolvedStepFunc)
    ) {
      throw new ScenarioVirtualUserRequired(resolvedStepFunc)
    }

    const declared = this.declaredSurfaces(packageName, resolvedStepFunc)
    const resolution = resolveScenarioSurfaces(phase, declared, this.runSurface)

    return await this.engine.inlineStep(
      runId,
      stepName,
      async () => {
        const runOnSurface = async (surface: ScenarioSurface) => {
          // No `rpc` yet — runPikkuFunc attaches it lazily for the invocation.
          const wire: PikkuRawWire = {
            ...runTraceWire(await this.engine.getRunTraceparent(runId)),
            workflow: workflowWire,
            scenario: workflowWire,
            pikkuUserId: workflowWire.pikkuUserId,
            virtualUsers: this.runVirtualUsers.get(runId),
            ...(virtualUser ? { virtualUser } : {}),
            scenarioStep: {
              name: resolvedStepFunc,
              stepName,
              runId,
              phase,
              surface,
              env: this.scenarioEnvironment,
            },
          }
          if (surface === 'browser') {
            if (!this.scenarioBrowserProvider) {
              throw new ScenarioBrowserUnavailable(resolvedStepFunc)
            }
            // The dispatch guard above already refused an anonymous call, and a
            // browser binding always requires one.
            wire.browser = await this.scenarioBrowserProvider.sessionFor(
              virtualUser!.name
            )
            const offsetMs = this.videoOffsetFor(virtualUser!.name)
            if (offsetMs !== undefined) {
              this.recordVideoOffset(
                runId,
                stepName,
                virtualUser!.name,
                offsetMs
              )
            }
          }
          const result = await runPikkuFunc(
            'workflow',
            workflowName,
            resolvedStepFunc,
            {
              singletonServices: getSingletonServices()!,
              createWireServices: getCreateWireServices(),
              data: () => data,
              wire,
              packageName: packageName ?? undefined,
            }
          )
          return result
        }

        if (resolution.kind === 'action') {
          if (
            resolution.fellBack &&
            (this.strictSurface || !declared.includes('default'))
          ) {
            throw new ScenarioNoSurfaceBinding(
              resolvedStepFunc,
              declared,
              this.runSurface
            )
          }
          return await runOnSurface(resolution.surface)
        }

        if (resolution.surfaces.length === 0) {
          throw new ScenarioNoWitness(
            resolvedStepFunc,
            declared,
            this.runSurface
          )
        }

        if (this.strictSurface && resolution.unwitnessed) {
          throw new ScenarioUnwitnessedAssertion(
            resolvedStepFunc,
            declared,
            this.runSurface,
            resolution.surfaces
          )
        }

        // A `then` runs every witness it has and they must agree. The surface
        // witness runs first so that when the page is the thing that is wrong,
        // it is the failure that surfaces.
        let first: { surface: ScenarioSurface; observed: unknown } | undefined
        for (const surface of resolution.surfaces) {
          const observed = await runOnSurface(surface)
          if (!first) {
            first = { surface, observed }
            continue
          }
          if (!witnessesAgree(first.observed, observed)) {
            throw new ScenarioWitnessDisagreement(resolvedStepFunc, first, {
              surface,
              observed,
            })
          }
          // Keep whichever witness actually reported a value, so a step pairing
          // a returning witness with a throwing one still records an output.
          if (first.observed === undefined) {
            first = { surface, observed }
          }
        }
        return first?.observed
      },
      {
        description,
        // Retrying a failed assertion is the wrong behaviour for a test
        // primitive, so steps opt out of the workflow-wide retry default.
        retries: options?.retries ?? 0,
        retryDelay: options?.retryDelay,
      },
      data,
      resolvedStepFunc
    )
  }

  private scenarioStepConfig(
    packageName: string | null,
    stepFunc: string
  ): ScenarioFunctionConfig | undefined {
    const localName =
      packageName && stepFunc.startsWith(`${packageName}:`)
        ? stepFunc.slice(packageName.length + 1)
        : stepFunc
    return pikkuState(packageName, 'function', 'functions').get(localName)
  }

  private scenarioStepDescription(
    packageName: string | null,
    stepFunc: string
  ): string | undefined {
    return this.scenarioStepConfig(packageName, stepFunc)?.description
  }

  /**
   * Which surfaces a step declares a binding for. A step that declares none is
   * treated as server-side only, which is what an ordinary function is.
   */
  private declaredSurfaces(
    packageName: string | null,
    stepFunc: string
  ): ScenarioSurface[] {
    const surfaces = this.scenarioStepConfig(packageName, stepFunc)?.surfaces
    return surfaces?.length ? surfaces : ['default']
  }

  /**
   * Whether a step is driven by a virtual user, and so must be given one. Stamped by
   * the definer from a `browser` binding or an explicit `virtualUser: true`.
   */
  private requiresVirtualUser(
    packageName: string | null,
    stepFunc: string
  ): boolean {
    return (
      this.scenarioStepConfig(packageName, stepFunc)?.requiresVirtualUser ===
      true
    )
  }
}
