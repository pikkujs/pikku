import type { FunctionsMeta } from '@pikku/core/services'
import { isHarnessFunction } from '@pikku/harness'
import type { SerializedWorkflowGraphs } from '@pikku/inspector/workflow-graph'
import { resolveFromProject } from '../../../utils/resolve-from-project.js'

export type WiringFileMap = Map<string, { path: string; exportedName: string }>

/**
 * Scenario steps and scenarios are ordinary pikku functions and workflows, so
 * without a split they register into the same bootstrap a deployed server
 * imports — dragging every step body (and whatever it imports: Playwright, test
 * fixtures, assertion helpers) into production. These partitions are what keep
 * them in `.pikku/scenarios/`, reachable only from `pikku scenario run`.
 */
export const isScenarioStep = (
  meta: FunctionsMeta[string] | undefined
): boolean => meta?.scenarioStep === true

/**
 * A scenario's own body is a function too, so the app meta used to carry every
 * scenario's name, schemas and hashes — and a deployed bundle imports that meta
 * wholesale. Both kinds belong on the scenario side of the split.
 */
export const isScenarioFunction = (
  meta: FunctionsMeta[string] | undefined
): boolean => isScenarioStep(meta) || meta?.scenario === true

/**
 * A harness gate, marked `harness` rather than `scenario`: it is run by a
 * harness engine, not by `pikku scenario run`, so it goes to neither side of
 * the scenario split. The partitions below leave it out of the app; whatever
 * runs a harness reads its gates from the generated harness meta.
 */
export { isHarnessFunction }

export const partitionScenarioFunctions = (
  files: WiringFileMap,
  functionsMeta: FunctionsMeta
): { app: WiringFileMap; scenario: WiringFileMap } => {
  const app: WiringFileMap = new Map()
  const scenario: WiringFileMap = new Map()
  for (const [name, entry] of files) {
    if (isScenarioFunction(functionsMeta[name])) {
      scenario.set(name, entry)
    } else if (!isHarnessFunction(functionsMeta[name])) {
      app.set(name, entry)
    }
  }
  return { app, scenario }
}

export const partitionScenarioFunctionsMeta = (
  functionsMeta: FunctionsMeta
): { app: FunctionsMeta; scenario: FunctionsMeta } => {
  const app: FunctionsMeta = {}
  const scenario: FunctionsMeta = {}
  for (const [name, meta] of Object.entries(functionsMeta)) {
    if (isScenarioFunction(meta)) {
      scenario[name] = meta
    } else if (!isHarnessFunction(meta)) {
      app[name] = meta
    }
  }
  return { app, scenario }
}

/**
 * Whether a project declares anything that needs the scenario runtime: a
 * scenario, a feature, or a step. A project without one gets a barrel that
 * imports nothing from `@pikku/test`. `forced` asks for the full barrel anyway
 * (`PIKKU_FULL_SCENARIO_BARREL=1`), which the build sets when it generates the
 * projects the surface doc describes: they declare no scenario, and without it
 * the doc would not list `pikkuScenario` and the rest of the scenario surface.
 */
export const declaresScenarios = (
  scenarioNames: readonly string[],
  featureFiles: ReadonlyMap<string, unknown>,
  functionsMeta: FunctionsMeta,
  forced = false
): boolean =>
  forced ||
  scenarioNames.length > 0 ||
  featureFiles.size > 0 ||
  Object.values(functionsMeta).some(isScenarioFunction)

/**
 * A bootstrap pass has inspected nothing, so `declared` is always false there.
 * The first full inspection imports the step files while the bootstrap barrel is
 * still on disk, so bootstrap writes the full one wherever `@pikku/test`
 * resolves, and the pass after the inspection settles which one stays.
 */
export const needsFullScenarioBarrel = (
  declared: boolean,
  bootstrap: boolean,
  barrelDir: string
): boolean =>
  declared ||
  (bootstrap &&
    resolveFromProject(barrelDir, '@pikku/test/package.json') !== undefined)

export const isScenarioWorkflow = (
  graphMeta: SerializedWorkflowGraphs,
  name: string
): boolean => (graphMeta as Record<string, any>)[name]?.source === 'scenario'

export const partitionScenarioWorkflows = (
  workflowNames: string[],
  workflowFiles: WiringFileMap,
  graphMeta: SerializedWorkflowGraphs
): {
  appNames: string[]
  scenarioNames: string[]
  appFiles: WiringFileMap
  scenarioFiles: WiringFileMap
} => {
  const appNames: string[] = []
  const scenarioNames: string[] = []
  for (const name of workflowNames) {
    if (isScenarioWorkflow(graphMeta, name)) {
      scenarioNames.push(name)
    } else {
      appNames.push(name)
    }
  }

  const appFiles: WiringFileMap = new Map()
  const scenarioFiles: WiringFileMap = new Map()
  for (const [name, entry] of workflowFiles) {
    if (isScenarioWorkflow(graphMeta, name)) {
      scenarioFiles.set(name, entry)
    } else {
      appFiles.set(name, entry)
    }
  }

  return { appNames, scenarioNames, appFiles, scenarioFiles }
}

/**
 * Drop every scenario, step and harness gate from a function meta map. The
 * deploy analyzer reads inspector state rather than the partitioned codegen
 * output, so it needs the same split applied before it decides what a
 * deployment contains.
 */
export const withoutScenarios = (functionsMeta: FunctionsMeta): FunctionsMeta =>
  Object.fromEntries(
    Object.entries(functionsMeta).filter(
      ([, meta]) => !isScenarioFunction(meta) && !isHarnessFunction(meta)
    )
  )

export const withoutScenarioWorkflows = (
  graphMeta: SerializedWorkflowGraphs
): SerializedWorkflowGraphs =>
  Object.fromEntries(
    Object.entries(graphMeta ?? {}).filter(
      ([name]) => !isScenarioWorkflow(graphMeta, name)
    )
  ) as SerializedWorkflowGraphs
