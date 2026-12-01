import { pikkuScenarioStep } from '#pikku/scenario'

export const greetsPolitely = pikkuScenarioStep<
  { name: string },
  { text: string }
>({
  name: 'greetsPolitely',
  description: 'greets someone',
  default: async (_services, { name }) => ({ text: `Hello ${name}` }),
})

export const seesTheGreeting = pikkuScenarioStep<
  { text: string },
  { text: string }
>({
  name: 'seesTheGreeting',
  description: 'sees the greeting',
  default: async (_services, { text }) => {
    if (!text.startsWith('Hello')) {
      throw new Error(`not a greeting: ${text}`)
    }
    return { text }
  },
})
