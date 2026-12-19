import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { LocalCredentialService } from '@pikku/core/services'
import { UnauthorizedError } from '@pikku/core/errors'
import {
  approveConnector,
  credentialConnection,
  type ConnectorTools,
} from '@pikku/connectors'
import { pikkuHarnessGate } from '../../src/index.js'
import { runHarness } from '../../src/engine/engine.js'
import { removeThrowaways, throwawayRepo, workflowRun } from './test-support.js'

after(removeThrowaways)

const project = { organizationId: 'local', projectId: 'garden' }
const gate = pikkuHarnessGate({
  name: 'evidence',
  description: 'Read the approved source',
  failOn: 'high',
  writes: [],
  func: async () => [],
})

for (const outcome of ['done', 'failed'] as const) {
  test(
    'a local research run loses connector access when it ends as ' + outcome,
    async () => {
      const worktree = await throwawayRepo()
      const credentials = new LocalCredentialService()
      await credentials.set('catalogue', { key: 'test-key' })
      const connection = await credentialConnection<{ key: string }>(
        credentials,
        { ...project, credential: 'catalogue', scopes: ['read'] }
      )
      let saved: ConnectorTools | undefined
      const run = await workflowRun(async (workflow) => {
        const { id: runId } = await workflow.getRun()
        const grant = approveConnector(
          connection,
          {
            credential: 'catalogue',
            operations: {
              products: {
                effect: 'read',
                scopes: ['read'],
                execute: async (value, resource) => {
                  assert.equal(value.key, 'test-key')
                  return [resource]
                },
              },
            },
          },
          {
            consumer: { ...project, purpose: 'research', runId },
            expiresAt: Date.now() + 60000,
            operations: ['products'],
            resource: 'store-a',
          }
        )
        return runHarness({
          workflow,
          worktree,
          base: 'main',
          harness: { name: 'research', gates: [gate] },
          services: {},
          markDone: async () => {},
          research: { ...project, grant },
          agent: async ({ research }) => {
            assert.ok(research)
            saved = research
            assert.deepEqual(Object.keys(research).sort(), [
              'execute',
              'operations',
            ])
            assert.deepEqual(await research.execute('products'), ['store-a'])
            await assert.rejects(research.execute('delete'), UnauthorizedError)
            return { outcome }
          },
        })
      })
      assert.equal((await run.output())?.status, outcome)
      assert.ok(saved)
      await assert.rejects(saved.execute('products'), UnauthorizedError)
      assert.doesNotMatch(
        JSON.stringify(await run.service.getRunSteps(run.runId)),
        /test-key/
      )
    }
  )
}
