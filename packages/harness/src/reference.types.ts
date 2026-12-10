import type {
  PikkuHarness,
  PikkuHarnessGate,
  PikkuHarnessGateAgent,
} from './harness.types.js'

/**
 * What a gather leaves behind, as `reference.json` in the reference's folder
 * (`artifacts/references/<id>/`). Everything downstream reads this, never the
 * folder's name or what else is in it.
 */
export type ReferenceManifest = {
  version: 1
  /** The project's name for this source; also its folder. */
  id: string
  /** Which reference gathered it. */
  kind: string
  /** What was asked for: a URL, a repository, a link. Never a credential. */
  input: Record<string, unknown>
  /** When the source was read, and which revision of it when it has one. */
  source: { at: string; revision?: string }
  /** The id of the user it was gathered as. */
  gatheredBy?: string
  /** What a change can say it covers, such as `page:/pricing` or `entity:Plan`. */
  parts: string[]
}

/** What the runner hands a gather function. */
export type PikkuReferenceGatherWire = {
  id: string
  /** The folder to write the snapshot into, created empty by the runner. */
  out: string
  /** The last snapshot's manifest, on a refresh. */
  previous?: ReferenceManifest
  signal: AbortSignal
}

/**
 * Reads a source into a snapshot. A function when it is plain code; a harness
 * when a model does the reading.
 */
export type PikkuReferenceGather<Input = any, Services = any> =
  | ((
      services: Services,
      input: Input,
      wire: { reference: PikkuReferenceGatherWire }
    ) => Promise<ReferenceManifest>)
  | PikkuHarness

/**
 * A kind of source a project is rebuilt from or checked against: a website, a
 * codebase, an artifact. A project attaches as many as it likes. Planning is
 * not declared here: one planning step reads every attached snapshot together.
 */
export type PikkuHarnessReference<Input = any, Services = any> = {
  name: string
  description: string
  /** The schema of what a person gives to attach one. */
  input: unknown
  gather: PikkuReferenceGather<Input, Services>
  /** The skill the planner reads to plan from this kind of snapshot. */
  skill: string
  /**
   * Checks the build against the snapshot, for the parts a change covers.
   * Without one, nothing may claim the source was replicated.
   */
  compare?: PikkuHarnessGate<Services> | PikkuHarnessGateAgent
  /** Gates an intake harness adds when a snapshot of this kind is attached: the plan must pass them. */
  intake?: { gates: PikkuHarnessGate[] }
}
