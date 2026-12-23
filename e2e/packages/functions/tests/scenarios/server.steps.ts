import { pikkuScenarioStep, requireScenarioEnv } from '#pikku/scenario'

export const restartServer = pikkuScenarioStep<void, void>({
  name: 'restartServer',
  description:
    'Kill the spawned server and wait for its replacement on the same port',
  default: async (_services, _input, { scenarioStep }) => {
    const { restartServer } = requireScenarioEnv(scenarioStep)
    if (!restartServer) throw new Error('Server restart requires --spawn')
    await restartServer()
  },
})
