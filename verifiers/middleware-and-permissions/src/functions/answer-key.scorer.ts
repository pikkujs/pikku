import { pikkuAgentJudge } from '#pikku/agent/pikku-agent-types.gen.js'

export const clarity = pikkuAgentJudge({
  name: 'clarity',
  description: 'Check whether the reply is easy to understand',
  model: 'test',
  goal: 'Grade the clarity of the answer.',
  sampleRate: 0,
})
