import { pikkuScenarioStep } from '#pikku/scenarios'

// @snippet start converseStep
// A virtual user can hold a free-form conversation with one of your AI agents.
// It drives the agent over the real transport, answers its tool-approval
// requests, and returns a verdict on whether the task was met. The
// conversation is a step, so the scenario that calls it stays a graph.
export const asksTheAssistantForAMug = pikkuScenarioStep<
  void,
  { passed: boolean; reasoning: string }
>({
  name: 'asksTheAssistantForAMug',
  description: 'asks the shop assistant to put a coffee mug in the basket',
  template: 'asks the shop assistant for a coffee mug',
  virtualUser: true,
  default: async (_services, _data, { virtualUser }) => {
    const verdict = await virtualUser.converse({
      agent: 'shopAssistant',
      task: 'Find a coffee mug in the shop and add one to my basket.',
      evaluate: 'The assistant found a mug and confirmed it is in the basket.',
    })
    if (!verdict.passed) {
      throw new Error(
        `Assistant flow failed: ${verdict.reasoning}\n${verdict.transcript.join('\n')}`
      )
    }
    return { passed: verdict.passed, reasoning: verdict.reasoning }
  },
})
// @snippet end converseStep

export const basketHoldsAnItem = pikkuScenarioStep<{ itemCount: number }, void>(
  {
    name: 'basketHoldsAnItem',
    description: 'fails when the basket is empty',
    template: 'has {itemCount} item(s) in the basket',
    default: async (_services, { itemCount }) => {
      if (itemCount === 0) {
        throw new Error('Assistant claimed success but the basket is empty')
      }
    },
  }
)
