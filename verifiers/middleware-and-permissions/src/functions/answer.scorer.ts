import { pikkuAgentScorer } from '#pikku/agent/pikku-agent-types.gen.js'

export const confidence = pikkuAgentScorer({
  name: 'confidence',
  description: 'Read an answer that should contain a numeric confidence',
  sampleRate: 0,
  score: ({ output }) => ({ score: Number(output) }),
})
