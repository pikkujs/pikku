/**
 * The scenario vocabulary core keeps: the shapes the inspectors emit and the
 * meta readers consume. Everything that runs a scenario lives in `@pikku/test`.
 */

/**
 * Which Gherkin-style keyword the reporter prefixes a scenario step with.
 *
 * Every step takes one. A scenario is read by people deciding whether it
 * describes the behaviour they wanted, and a step that says only what it does
 * without saying whether it is setup, action or claim is the one nobody can
 * check — which is also why PKU680 can tell a scenario that never asserts.
 */
export type ScenarioStepPhase = 'given' | 'when' | 'then'

/**
 * Who acts in a step.
 *
 * `virtualUser` is a person driving the system through one of its surfaces — the
 * ordinary `pikkuScenarioStep`. `platform` is the app acting on itself ("the
 * platform has expired the trial"), and `addon` is a third-party system acting
 * on it ("Stripe's webhook arrives"), contributed by the addon that wraps that
 * service.
 *
 * The three are separate declarations rather than a field on one, so the
 * inspector verifies a step's kind by which function was called rather than by
 * trusting a string literal — and so an addon package exports only addon steps,
 * which is checkable.
 */
export type ScenarioStepKind = 'virtualUser' | 'platform' | 'addon'

/**
 * How a virtual user drives the system for one step.
 *
 * A step declares one implementation per surface it supports, and the runner
 * picks between them — so the same ladder can run through a real browser, over
 * the websocket, or entirely server-side.
 *
 * `default` is the floor: it is what every other surface falls back to, so it
 * can never itself fall back.
 */
export type ScenarioSurface = 'browser' | 'cli' | 'default'

export type FeatureMetaEntry = {
  scenario: string
  data?: unknown
}

/** Generated metadata for one feature. */
export type FeatureMeta = {
  id: string
  name: string
  description?: string
  tags: string[]
  /** Present only when the feature opted out; absent means documented. */
  document?: boolean
  entries: FeatureMetaEntry[]
  unresolvedEntries: number
  hasBefore: boolean
  hasAfter: boolean
}

/** Generated metadata for every feature, keyed by id. */
export type FeaturesMeta = Record<string, FeatureMeta>
