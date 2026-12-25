import {
  pikkuFeature,
  pikkuScenario,
  pikkuScenarioStep,
} from '#pikku/scenarios'

export const seesGeneratedOperation = pikkuScenarioStep<
  { result: number },
  void
>({
  name: 'seesGeneratedOperation',
  description: 'Check the RPC result and the index generated after inspection',
  default: async (_, { result }) => {
    const { functions } =
      await import('../../.pikku/compilers/arithmeticIndex.index.gen.js')
    if (result !== 10 || !functions.includes('doubleNumber')) {
      throw new Error('Expected the indexed operation to double five')
    }
  },
})

export const generatedOperation = pikkuScenario({
  title: 'Call a generated operation as an authenticated user',
  func: async (_, __, { scenario, virtualUsers }) => {
    const { result } = await scenario.do(
      'Ada doubles five',
      'doubleNumber',
      {
        value: 5,
      },
      { virtualUser: virtualUsers.ada }
    )
    await scenario.then(
      'The indexed function returned ten',
      'seesGeneratedOperation',
      { result }
    )
  },
})

export const compilerFeature = pikkuFeature({
  name: 'Project compilers',
  scenarios: [generatedOperation],
})
