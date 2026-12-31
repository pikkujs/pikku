import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { HarnessAgent } from '../../src/engine/engine.js'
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
      let saved: Parameters<HarnessAgent>[0]['research']
      const run = await workflowRun(async (workflow) => {
        const { id: runId } = await workflow.getRun()
        let revoked = false
        const grant = {
          forConsumer(consumer: unknown) {
            assert.deepEqual(consumer, {
              ...project,
              purpose: 'research',
              runId,
            })
            return {
              operations: ['products'],
              async execute(name: string) {
                if (revoked || name !== 'products') throw new Error('Denied')
                return ['store-a']
              },
            }
          },
          revoke() {
            revoked = true
          },
          secret: 'test-key',
        }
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
            await assert.rejects(research.execute('delete'), /Denied/)
            return { outcome }
          },
        })
      })
      assert.equal((await run.output())?.status, outcome)
      assert.ok(saved)
      await assert.rejects(saved.execute('products'), /Denied/)
      assert.doesNotMatch(
        JSON.stringify(await run.service.getRunSteps(run.runId)),
        /test-key/
      )
    }
  )
}
