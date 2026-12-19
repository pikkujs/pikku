import { pikkuFeature, pikkuScenario } from '#pikku/scenarios'

/**
 * Passes only on a server that was started with the host's platform services
 * module (`--platform-services ./src/host/platform-services.ts`).
 */
export const hostTagScenario = pikkuScenario({
  title: 'The spawned server runs with the host platform services',
  tags: ['platform-services'],
  func: async (_services, _input, { scenario, virtualUsers }) => {
    if (!virtualUsers?.ada) {
      throw new Error('hostTagScenario needs the `ada` virtual user')
    }
    const { tag } = await scenario.do(
      'ada reads the host tag',
      'readHostTag',
      { probe: true },
      { virtualUser: virtualUsers.ada }
    )
    if (tag !== 'from-host') throw new Error(`the host tag was '${tag}'`)
  },
})

export const hostTagFeature = pikkuFeature({
  name: 'Host platform services',
  description: 'A scenario whose result depends on the host platform services',
  tags: ['platform-services'],
  scenarios: [hostTagScenario],
})
