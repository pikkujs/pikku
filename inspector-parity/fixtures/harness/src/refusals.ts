import {
  pikkuHarness,
  pikkuHarnessGate,
  pikkuHarnessGateAgent,
  type HarnessFinding as Finding,
} from '@pikku/harness'

const makeGates = () => ['check']
const paths = ['src/**']

export const typoHarness = pikkuHarness({
  name: 'typo',
  description: 'Lists a gate nobody declares',
  agent: { model: 'default' },
  gates: ['check', 'chek'],
})

export const computedHarness = pikkuHarness({
  name: 'computed',
  description: 'Builds its gate list at run time',
  agent: { model: 'default' },
  gates: makeGates(),
})

export const callEntryHarness = pikkuHarness({
  name: 'callEntry',
  description: 'Lists a gate by calling something',
  agent: { model: 'default' },
  gates: ['check', makeGates()[0]],
})

export const noModelHarness = pikkuHarness({
  name: 'noModel',
  description: 'Has no builder model',
  gates: ['check'],
})

export const bodilessGate = pikkuHarnessGate({
  name: 'bodiless',
  description: 'Declares no func',
  failOn: 'high',
})

export const looseGate = pikkuHarnessGate({
  name: 'loose',
  description: 'Has a severity that does not exist',
  failOn: 'severe',
  func: async (): Promise<Finding[]> => [],
})

export const computedWritesGate = pikkuHarnessGate({
  name: 'computedWrites',
  description: 'Declares writes from a variable',
  failOn: 'low',
  writes: paths,
  func: async (): Promise<Finding[]> => [],
})

export const goallessAgent = pikkuHarnessGateAgent({
  name: 'goalless',
  description: 'Has no goal',
  model: 'cheap',
  failOn: 'high',
})

export const clashingAgent = pikkuHarnessGateAgent({
  name: 'check',
  description: 'Has the name of a gate',
  model: 'cheap',
  goal: 'Anything',
  failOn: 'low',
})

const selfSpread: string[] = [...selfSpread]

export const selfSpreadHarness = pikkuHarness({
  name: 'selfSpread',
  description: 'Spreads a gate list into itself',
  agent: { model: 'default' },
  gates: selfSpread,
})

const promptPath = () => 'agent/prompt.md'

export const computedPromptHarness = pikkuHarness({
  name: 'computedPrompt',
  description: 'Builds its prompt path at run time',
  agent: { model: 'default', prompt: promptPath() },
  gates: ['check'],
})

export const emptyServerHarness = pikkuHarness({
  name: 'emptyServer',
  description: 'Names an MCP server with nothing to connect to',
  agent: { model: 'default', mcp: { nothing: { description: 'x' } } as any },
  gates: ['check'],
})

export const computedWritesHarness = pikkuHarness({
  name: 'computedWrites',
  description: 'Builds its writes at run time',
  agent: { model: 'default' },
  gates: ['check'],
  writes: paths,
})

const shared = { writes: ['**'] }
const writes = ['**']

export const spreadHarness = pikkuHarness({
  name: 'spreadHarness',
  description: 'Takes part of itself from a spread',
  agent: { model: 'default' },
  gates: ['check'],
  ...shared,
})

export const spreadAgentHarness = pikkuHarness({
  name: 'spreadAgent',
  description: 'Takes part of its agent from a spread',
  agent: { model: 'default', ...{ tools: 'bash' } },
  gates: ['check'],
})

export const spreadTalkHarness = pikkuHarness({
  name: 'spreadTalk',
  description: 'Takes part of its talk override from a spread',
  agent: { model: 'default', talk: { ...{ tools: 'bash' } } },
  gates: ['check'],
})

export const spreadServerHarness = pikkuHarness({
  name: 'spreadServer',
  description: 'Takes part of an MCP server from a spread',
  agent: {
    model: 'default',
    mcp: { x: { command: 'x', ...{ env: { A: 'b' } } } },
  },
  gates: ['check'],
})

export const spreadGate = pikkuHarnessGate({
  name: 'spreadGate',
  description: 'Takes its writes from a spread',
  failOn: 'low',
  ...shared,
  func: async (): Promise<Finding[]> => [],
})

export const shorthandWritesGate = pikkuHarnessGate({
  name: 'shorthandWrites',
  description: 'Names its writes by shorthand',
  failOn: 'low',
  writes,
  func: async (): Promise<Finding[]> => [],
})
