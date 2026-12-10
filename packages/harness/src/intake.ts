import { HarnessInfraError } from './engine/finding.js'
import { pikkuHarness, pikkuHarnessGate } from './harness.js'
import type {
  HarnessAgentDeclaration,
  PikkuHarness,
  PikkuHarnessGate,
} from './harness.types.js'
import type { PlanReview } from './pi/plan-reviewer.js'
import type {
  PikkuHarnessReference,
  ReferenceManifest,
} from './reference.types.js'

/** What an intake agent may commit: its notes and its plan, never the capture it plans from. */
export const INTAKE_WRITES = ['knowledge/**', 'artifacts/plan.json']

/**
 * A gate where a model reads the plan: it runs after the cheap gates, and each
 * problem the `planReview` service names fails it.
 */
export const planReviewGate = (o: {
  name: string
  question: string
  /** The text the reviewer reads, built from the checkout the plan is in. */
  context: (worktree: string) => Promise<string>
}): PikkuHarnessGate<{ planReview?: PlanReview }> =>
  pikkuHarnessGate<{ planReview?: PlanReview }>({
    name: o.name,
    description: 'A model reads the plan against its rules',
    failOn: 'high',
    writes: [],
    afterGates: true,
    func: async ({ planReview }, _data, { gate }) => {
      if (!planReview)
        throw new HarnessInfraError(
          'precondition',
          `Gate ${o.name} needs a planReview service`
        )
      const problems = await planReview({
        question: o.question,
        context: await o.context(gate.worktree),
      })
      return problems.map((message) => ({
        severity: 'high',
        rule: 'plan-review',
        message,
      }))
    },
  })

/**
 * The harness that plans from the references a project has attached: the
 * generic gates, then the gates of each attached kind, with the gates that
 * `afterGates` last, so a model reads only a plan the cheap gates passed.
 */
export const intakeHarness = (o: {
  name: string
  description: string
  agent: HarnessAgentDeclaration
  gates: PikkuHarnessGate[]
  references: PikkuHarnessReference[]
  manifests: ReferenceManifest[]
  policy?: PikkuHarness['policy']
}): PikkuHarness => {
  const attached = new Set(o.manifests.map(({ kind }) => kind))
  const gates = [
    ...o.gates,
    ...o.references.flatMap((reference) =>
      attached.has(reference.name) ? (reference.intake?.gates ?? []) : []
    ),
  ]
  const names = new Set<string>()
  const mayWrite = new Set(['.pikku/**', ...INTAKE_WRITES])
  for (const { name, writes } of gates) {
    if (names.has(name))
      throw new Error(`Harness ${o.name} has two gates named ${name}`)
    names.add(name)
    const stray = writes.find((path) => !mayWrite.has(path))
    if (stray)
      throw new Error(
        `Gate ${name} of harness ${o.name} declares writes to ${stray}: an intake gate may change only ${[...mayWrite].join(', ')}`
      )
  }
  return pikkuHarness({
    name: o.name,
    description: o.description,
    agent: o.agent,
    gates: [
      ...gates.filter((gate) => !gate.afterGates),
      ...gates.filter((gate) => gate.afterGates),
    ],
    writes: INTAKE_WRITES,
    ...(o.policy ? { policy: o.policy } : {}),
  })
}
