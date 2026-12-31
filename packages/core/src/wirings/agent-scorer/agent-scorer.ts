import type {
  JudgeToolCallDisclosure,
  PikkuAgentScorer,
  ScorerInput,
  ScorerOutput,
} from './agent-scorer.types.js'

const assertSampleRate = (name: string, sampleRate: number | undefined) => {
  if (sampleRate === undefined) return 1
  if (!Number.isFinite(sampleRate) || sampleRate < 0 || sampleRate > 1) {
    throw new Error(
      `Scorer '${name}' has a sampleRate of ${sampleRate} — it is a fraction of live runs to grade, so it must be between 0 and 1`
    )
  }
  return sampleRate
}

/**
 * A heuristic scorer: pure code over the finished run, no model call, so it
 * grades on the fast lane.
 *
 * @example snippet: agentScorer
 */
export const pikkuAgentScorer = <Services = any>(config: {
  /** Identifies the scorer in results and in the Console. Unique per project. */
  name: string
  /** What this scorer grades, in one line, for whoever reads the score later. */
  description: string
  /** 0..1 fraction of live runs to grade. Defaults to all of them. */
  sampleRate?: number
  /**
   * Grades against a known-correct answer. Such a scorer is test-only — live
   * traffic has no answer key, so the runtime never samples it.
   */
  requiresReference?: boolean
  /**
   * Return `{ score, reason }` with a finite score between 0 and 1 inclusive.
   * Runs in-process, so it may use your own services.
   */
  score: (
    input: ScorerInput,
    services: Services
  ) => ScorerOutput | Promise<ScorerOutput>
}): PikkuAgentScorer<Services> => ({
  name: config.name,
  description: config.description,
  lane: 'fast',
  sampleRate: assertSampleRate(config.name, config.sampleRate),
  requiresReference: config.requiresReference ?? false,
  score: config.score,
})

/**
 * An LLM-judge scorer: the runtime makes the model call and forces a structured
 * `{ score, reason }`, so a judge is a rubric rather than a prompt to parse.
 *
 * The rubric field is `goal`, matching `pikkuAgent`'s prompt vocabulary — a
 * judge is a degenerate agent, and should use the same word for the same thing.
 * `prompt` is the escape hatch for non-standard framing.
 *
 * @example snippet: agentJudge
 */
export const pikkuAgentJudge = <Services = any>(config: {
  /** Identifies the judge in results and in the Console. Unique per project. */
  name: string
  /** What this judge grades, in one line, for whoever reads the score later. */
  description: string
  /** 0..1 fraction of live runs to grade. Defaults to all of them. */
  sampleRate?: number
  /**
   * Grades against a known-correct answer. Such a judge is test-only — live
   * traffic has no answer key, so the runtime never samples it.
   */
  requiresReference?: boolean
  /** The model that grades, e.g. `'claude-sonnet-4-5'`. Not the model under test. */
  model: string
  /** The rubric: what a good answer looks like, phrased as the goal it should meet. */
  goal: string
  /**
   * How much of the run's trajectory to disclose to the judge. Defaults to
   * `names`: enough to tell a tool-backed answer from an invented one, without
   * sending a third-party model the rows the tools returned.
   */
  toolCalls?: JudgeToolCallDisclosure
  /**
   * Replaces the generated rubric prompt outright, for framing `goal` cannot
   * express. The `{ score, reason }` response is still forced.
   */
  prompt?: (input: ScorerInput) => string
}): PikkuAgentScorer<Services> => ({
  name: config.name,
  description: config.description,
  lane: 'slow',
  sampleRate: assertSampleRate(config.name, config.sampleRate),
  requiresReference: config.requiresReference ?? false,
  judge: {
    model: config.model,
    goal: config.goal,
    toolCalls: config.toolCalls ?? 'names',
    ...(config.prompt ? { prompt: config.prompt } : {}),
  },
})
