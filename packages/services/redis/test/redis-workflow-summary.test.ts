import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import Redis from 'ioredis-mock'
import { defineServiceTests } from '@pikku/test'
import { InMemoryLeaseService } from '@pikku/core/services'

import { RedisWorkflowService } from '../src/redis-workflow-service.js'
import { RedisWorkflowRunService } from '../src/redis-workflow-run-service.js'

const KEY_PREFIX = 'workflows'

defineServiceTests({
  name: 'redis (ioredis-mock)',
  services: {
    workflowSummary: async () => {
      const redis: any = new Redis()
      await redis.flushall()
      const workflowService = new RedisWorkflowService(redis, {
        keyPrefix: KEY_PREFIX,
        leaseService: new InMemoryLeaseService(),
      })
      return {
        workflowService,
        runService: new RedisWorkflowRunService(redis, KEY_PREFIX),
        // The run hash and every index scored by the run's start.
        backdate: async (runId, createdAt, updatedAt) => {
          const runKey = `${KEY_PREFIX}:run:${runId}`
          const [workflow, status, failedStep] = await redis.hmget(
            runKey,
            'workflow',
            'status',
            'failedStep'
          )
          await redis.hset(runKey, 'createdAt', String(createdAt.getTime()))
          if (updatedAt) {
            await redis.hset(runKey, 'updatedAt', String(updatedAt.getTime()))
          }
          await redis.zadd(
            `${KEY_PREFIX}:summary:${workflow}:status:${status}`,
            createdAt.getTime(),
            runId
          )
          const updated = Number(
            updatedAt?.getTime() ?? (await redis.hget(runKey, 'updatedAt'))
          )
          await redis.zadd(
            `${KEY_PREFIX}:summary:${workflow}:status:${status}:updated`,
            updated,
            runId
          )
          await redis.zadd(
            `${KEY_PREFIX}:summary:${workflow}:status:${status}:duration`,
            updated - createdAt.getTime(),
            runId
          )
          if (status === 'failed' && failedStep) {
            await redis.zadd(
              `${KEY_PREFIX}:summary:${workflow}:failed-step:${failedStep}`,
              createdAt.getTime(),
              runId
            )
          }
        },
      }
    },
  },
})

describe('redis workflow cleanup and recount', () => {
  const wire = { type: 'test' }
  const harness = async () => {
    const redis: any = new Redis()
    await redis.flushall()
    const workflowService = new RedisWorkflowService(redis, {
      keyPrefix: KEY_PREFIX,
      leaseService: new InMemoryLeaseService(),
    })
    const runService = new RedisWorkflowRunService(redis, KEY_PREFIX)
    return { redis, workflowService, runService }
  }
  const backdate = async (redis: any, runId: string, workflow: string) => {
    const past = Date.now() - 10 * 24 * 60 * 60 * 1000
    await redis.hset(`${KEY_PREFIX}:run:${runId}`, 'createdAt', String(past))
    await redis.zadd(
      `${KEY_PREFIX}:summary:${workflow}:status:cancelled`,
      past,
      runId
    )
  }

  test('clearRuns leaves a run that began compensating after it was selected', async () => {
    const { redis, workflowService, runService } = await harness()
    const runId = await workflowService.createRun('wf', {}, false, 'h', wire)
    const step = await workflowService.insertStepState(runId, 's', 'rpc', {})
    await workflowService.setStepResult(step.stepId, { ok: true })
    await workflowService.updateRunStatus(runId, 'cancelled')
    await backdate(redis, runId, 'wf')

    const index = (runService as any).index
    const runsBefore = index.runsBefore.bind(index)
    index.runsBefore = async (...args: unknown[]) => {
      const selected = await runsBefore(...args)
      await workflowService.updateRunStatus(runId, 'compensating')
      return selected
    }

    const deleted = await runService.clearRuns({
      workflowName: 'wf',
      olderThan: new Date(Date.now() - 24 * 60 * 60 * 1000),
    })
    assert.equal(deleted, 0)
    assert.ok(await runService.getRun(runId))
    assert.equal((await runService.getRunSteps(runId)).length, 1)
  })

  test('recount keeps step bytes of a run id with colons and finds failures of runs written before failedStep', async () => {
    const { redis, workflowService, runService } = await harness()
    const runId = await workflowService.createRun('wf', {}, false, 'h', wire, {
      runId: 'tenant:42',
    })
    const step = await workflowService.insertStepState(
      runId,
      'charge',
      'rpc',
      {}
    )
    await workflowService.setStepError(step.stepId, new Error('x'.repeat(300)))
    await workflowService.updateRunStatus(runId, 'failed')

    await redis.hdel(`${KEY_PREFIX}:run:${runId}`, 'failedStep', 'storedBytes')
    await redis.del(
      `${KEY_PREFIX}:summary:wf:failed-steps`,
      `${KEY_PREFIX}:summary:wf:failed-step:charge`,
      `${KEY_PREFIX}:summary:wf:failed-latest`
    )
    await runService.recountStorage({ workflowName: 'wf' })

    const [summary] = await runService.getWorkflowSummary({
      since: new Date(Date.now() - 60_000),
    })
    assert.ok(summary!.storage!.bytes >= 300, 'the step error is counted')
    assert.deepEqual(
      summary!.failedSteps?.map((failed) => failed.stepName),
      ['charge']
    )
  })
})
