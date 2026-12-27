import { pikkuState } from '../../pikku-state.js'
import type { PikkuAgentScorer } from './agent-scorer.types.js'

/**
 * Registers a scorer's runtime config under its name. Called by generated code.
 *
 * Skipped with a warning when the inspector recorded no metadata (scorers must live in a `*.scorer.ts` file).
 *
 * @throws Error when a scorer with the same name is already registered.
 * @internal
 */
export const addAgentScorer = (
  scorerName: string,
  scorer: PikkuAgentScorer<any>,
  packageName: string | null = null
) => {
  const scorersMeta = pikkuState(packageName, 'agent', 'scorersMeta')
  if (!scorersMeta[scorerName]) {
    console.warn(
      `[pikku] Skipping AI scorer '${scorerName}' — metadata not found. Scorers must be declared in a *.scorer.ts file.`
    )
    return
  }
  const scorers = pikkuState(packageName, 'agent', 'scorers')
  if (scorers.has(scorerName)) {
    throw new Error(`AI scorer already exists: ${scorerName}`)
  }
  scorers.set(scorerName, scorer)
}

/** Every registered scorer, keyed by name. */
export const getAgentScorers = () => pikkuState(null, 'agent', 'scorers')

/** The inspector-generated metadata for every scorer, keyed by name. */
export const getAgentScorersMeta = () =>
  pikkuState(null, 'agent', 'scorersMeta')

/**
 * Resolve a scorer by name across every registered package, the way an agent's
 * tools are resolved: a scorer declared in an addon is nameable by an app agent.
 */
export const resolveAgentScorer = (
  scorerName: string
): PikkuAgentScorer<any> => {
  const scorer = pikkuState(null, 'agent', 'scorers').get(scorerName)
  if (!scorer) {
    throw new Error(`AI scorer not found: ${scorerName}`)
  }
  return scorer
}

/**
 * The scorers an agent asked to be graded by.
 *
 * A name that resolves to nothing is warned about rather than thrown: a missing
 * scorer must not take down a run that has already answered the user.
 */
export const scorersForAgent = (
  agentName: string,
  logger?: { warn: (message: string) => void }
): { key: string; scorer: PikkuAgentScorer<any> }[] => {
  const agent = pikkuState(null, 'agent', 'agents').get(agentName)
  const names = agent?.scorers ?? []
  const scorers: { key: string; scorer: PikkuAgentScorer<any> }[] = []
  for (const name of names) {
    const scorer = pikkuState(null, 'agent', 'scorers').get(name)
    if (!scorer) {
      logger?.warn(
        `[pikku] Agent '${agentName}' names scorer '${name}', which is not registered — skipping it`
      )
      continue
    }
    // The worker resolves the export key. The declared display name may differ.
    scorers.push({ key: name, scorer })
  }
  return scorers
}
