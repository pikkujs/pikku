import {
  pikkuHarness,
  pikkuHarnessGate,
  pikkuHarnessGateAgent,
  type HarnessFinding,
} from '@pikku/harness'
import type { HarnessGateName } from '#pikku/harness/pikku-harness-gate-names.gen.js'

export const verifierTypesGate = pikkuHarnessGate({
  name: 'verifierTypesGate',
  description: 'Reports a type error in the change',
  failOn: 'high',
  writes: [],
  func: async (): Promise<HarnessFinding[]> => [],
})

export const verifierReviewer = pikkuHarnessGateAgent({
  name: 'verifierReviewer',
  description: 'Reads the diff for dead code',
  model: 'cheap',
  goal: 'The change adds no unused code',
  failOn: 'high',
})

export const verifierHarness = pikkuHarness<HarnessGateName>({
  name: 'verifierHarness',
  description: 'Builds one changeset',
  agent: {
    model: 'default',
    prompt: 'agent/prompt.md',
    mcp: { blender: { command: 'uvx', args: ['blender-mcp'] } },
    talk: { tools: 'read' },
  },
  writes: ['src/**'],
  gates: [verifierTypesGate, verifierReviewer.with({ failOn: 'medium' })],
})

/** An engine runs gates listed by reference, with the `failOn` they declare. */
export const verifierRunnableHarness = pikkuHarness<HarnessGateName>({
  name: 'verifierRunnableHarness',
  description: 'Builds one changeset, runnable by the engine',
  agent: { model: 'default' },
  gates: [verifierTypesGate, verifierReviewer],
})

export const verifierExploration = pikkuHarness({
  name: 'verifierExploration',
  description: 'Explores a supplied image',
  agent: { model: 'default', skills: [] },
  assets: { accepts: ['image/*'], produces: ['image/png'] },
  gates: [],
})
