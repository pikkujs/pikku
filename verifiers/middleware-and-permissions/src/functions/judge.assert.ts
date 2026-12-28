import assert from 'node:assert/strict'
import { gradeRun } from '@pikku/core/agent-scorer'
import type { AgentRunnerParams, AgentStepResult } from '@pikku/core/services'
import { MockAgentRunner } from './agent.assert.js'

export const testJudgePrompt = async () => {
  class CaptureJudge extends MockAgentRunner {
    override async run(params: AgentRunnerParams): Promise<AgentStepResult> {
      const prompt = params.messages[0]?.content
      assert.ok(typeof prompt === 'string')
      assert.match(prompt, /Hello world/)
      assert.doesNotMatch(prompt, /scenario answer key/)
      return {
        ...(await super.run(params)),
        object: { score: 1, reason: 'Clear' },
      }
    }
  }

  const grade = await gradeRun(
    {
      scorerName: 'clarity',
      runId: 'clarity-check',
      agentName: 'testAgent',
      input: 'Say hello',
      output: 'Hello world',
      reference: 'scenario answer key',
      toolCalls: [],
      usage: { inputTokens: 10, outputTokens: 5 },
    },
    { agentRunner: new CaptureJudge() },
    { persist: false }
  )
  assert.equal(grade.score, 1)
}
