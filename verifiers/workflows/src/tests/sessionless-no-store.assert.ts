/**
 * A run with an owner needs a session store only when its work needs a session.
 * This app's services have no `sessionStore`, and the runs are inline, so a step
 * is executed through the same RPC wire the starter had.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { pikkuState } from '@pikku/core/state'
import { rpcService } from '@pikku/core/rpc'

import '../../.pikku/pikku-bootstrap.gen.js'
import { createSingletonServices } from '../services.js'
import { createConfig } from '../config.js'

describe('workflow runs without a session store', async () => {
  const workflowService = new InMemoryWorkflowService()
  const singletonServices = await createSingletonServices(
    await createConfig(),
    { workflowService }
  )
  pikkuState(null, 'package', 'singletonServices', singletonServices as any)
  assert.equal((singletonServices as any).sessionStore, undefined)

  const start = (name: string, startedWith?: object) =>
    workflowService.startWorkflow(
      name,
      { label: 'x' },
      { type: 'test', pikkuUserId: 'alice' } as any,
      rpcService.getContextRPCService(
        singletonServices as any,
        startedWith
          ? ({
              session: startedWith,
              getSession: () => startedWith,
            } as any)
          : ({} as any)
      ),
      { inline: true }
    )

  test('an auth: false workflow with sessionless steps and an owner completes', async () => {
    const { runId } = await start('sessionlessNoStoreWorkflow', {
      userId: 'alice',
      org: 'starter',
    })
    const run = await workflowService.getRun(runId)
    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.deepEqual(run?.output, {
      first: 'x',
      second: 'x',
      sawSession: false,
    })
  })

  test('a step that needs a session is refused', async () => {
    await assert.rejects(
      () => start('sessionNeedingNoStoreWorkflow'),
      /Authentication required/
    )
  })

  test('a step that needs a session is refused although the starter had one', async () => {
    await assert.rejects(
      () =>
        start('sessionNeedingNoStoreWorkflow', {
          userId: 'alice',
          org: 'starter',
        }),
      /Authentication required/
    )
  })
})
