import type { CoreWorkflow } from '@pikku/core/workflow'
import type { CoreFeature, FeaturePlanEntry } from './scenario.types.js'

const FEATURES_KEY = Symbol.for('@pikku/test/features')

type FeatureRegistry = Map<string | null, Map<string, CoreFeature>>

/**
 * The registry lives on `globalThis` under a `Symbol.for` key, so the CLI and
 * the generated scenario code agree on it even when each loaded its own copy of
 * this module.
 */
const registry = (): FeatureRegistry => {
  const holder = globalThis as { [FEATURES_KEY]?: FeatureRegistry }
  return (holder[FEATURES_KEY] ??= new Map())
}

/**
 * Registers a scenario feature. Called by generated code for each `pikkuFeature`.
 *
 * @internal
 */
export const addFeature = (
  featureId: string,
  feature: CoreFeature,
  packageName: string | null = null
) => {
  const reg = registry()
  let features = reg.get(packageName)
  if (!features) {
    features = new Map()
    reg.set(packageName, features)
  }
  features.set(featureId, feature)
}

/**
 * The features registered for one package (`null` is the main package).
 *
 * @internal
 */
export const getFeatures = (
  packageName: string | null = null
): Map<string, CoreFeature> => registry().get(packageName) ?? new Map()

/**
 * Forgets every registered feature.
 *
 * @internal
 */
export const resetFeatures = (): void => {
  registry().clear()
}

/**
 * Matches each feature's scenarios to the workflow names they are registered
 * under, merging feature and scenario tags. Entries that name a scenario no
 * workflow registration holds come back in `unresolved`.
 *
 * @internal
 */
export const resolveFeatureScenarios = (
  features: Map<string, CoreFeature>,
  registrations: Map<string, CoreWorkflow>
): {
  entries: FeaturePlanEntry[]
  unresolved: Array<{ featureId: string; index: number }>
} => {
  const nameByConfig = new Map<unknown, string>()
  for (const [name, registration] of registrations) {
    nameByConfig.set(registration.func, name)
  }

  const entries: FeaturePlanEntry[] = []
  const unresolved: Array<{ featureId: string; index: number }> = []

  for (const [featureId, feature] of features) {
    const scenarios = feature.scenarios ?? []
    for (let index = 0; index < scenarios.length; index++) {
      const entry = scenarios[index]!
      const pairing =
        typeof entry === 'object' && entry !== null && 'scenario' in entry
          ? (entry as { scenario: unknown; data?: unknown })
          : undefined
      const config = pairing ? pairing.scenario : entry
      const scenarioName = nameByConfig.get(config)
      if (!scenarioName) {
        unresolved.push({ featureId, index })
        continue
      }
      entries.push({
        featureId,
        featureName: feature.name ?? featureId,
        scenarioName,
        data: pairing?.data,
        tags: [
          ...new Set([
            ...((registrations.get(scenarioName)?.func as { tags?: string[] })
              ?.tags ?? []),
            ...(feature.tags ?? []),
          ]),
        ],
      })
    }
  }

  return { entries, unresolved }
}
