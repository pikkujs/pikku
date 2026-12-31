import test from 'node:test'
import assert from 'node:assert/strict'
import { postgresAIGatewayPlatformServices } from '../src/ai-gateway-platform-services.js'

const unused = async (): Promise<never> => {
  throw new Error('unexpected connection')
}
const options = { assignments: true, usage: false, connection: unused }
const requiredServices = ['aiGateway']

test('unused and injected gateway stores skip connection lookup', async () => {
  assert.deepEqual(
    await postgresAIGatewayPlatformServices(
      options,
      {},
      { requiredServices: [] }
    ),
    {}
  )
  const aiGatewayService = {
    seedModelAssignments: unused,
    getModelAssignment: unused,
    updateModelAssignment: unused,
  }
  assert.deepEqual(
    await postgresAIGatewayPlatformServices(
      options,
      { aiGatewayService },
      { requiredServices }
    ),
    {}
  )
})

test('optional database can be absent, configured assignments require a namespace', async () => {
  assert.deepEqual(
    await postgresAIGatewayPlatformServices(
      { ...options, connection: async () => undefined },
      {},
      { requiredServices }
    ),
    {}
  )
  await assert.rejects(
    async () =>
      postgresAIGatewayPlatformServices(
        { ...options, connection: async () => ({ url: 'unused' }) },
        {},
        { requiredServices }
      ),
    /AI_GATEWAY_PREFIX/
  )
})
