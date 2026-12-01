import { pikkuFeature, pikkuScenario } from '#pikku/scenario'

/**
 * Declared so the generated `#pikku/scenarios` barrel is the full one, which is
 * what the `@ts-expect-error` imports of private names in
 * type-tests/function/overload-shapes-are-private.ts need: against the stub
 * barrel, which exports nothing, they would pass for the wrong reason.
 */
export const greetingScenario = pikkuScenario<
  { name: string },
  { text: string }
>({
  title: 'Greeting',
  func: async (_services, data, { scenario }) => {
    const greeting = await scenario.when('greets', 'greetsPolitely', {
      name: data.name,
    })
    const seen = await scenario.then('sees it', 'seesTheGreeting', {
      text: greeting.text,
    })
    return { text: seen.text }
  },
})

export const greetingFeature = pikkuFeature({
  name: 'Greeting',
  scenarios: [greetingScenario],
})
