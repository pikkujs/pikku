import { pikkuFeature, pikkuScenario } from '#pikku/scenario'

export const greetingScenario = pikkuScenario<
  { name: string },
  { text: string }
>({
  title: 'Greeting',
  func: async (_services, data, { scenario }) => {
    const greeting = await scenario.when(
      'greets the visitor',
      'greetsPolitely',
      { name: data.name }
    )
    const seen = await scenario.then('sees the greeting', 'seesTheGreeting', {
      text: greeting.text,
    })
    return { text: seen.text }
  },
})

export const greetingFeature = pikkuFeature({
  name: 'Greeting',
  scenarios: [greetingScenario],
})
