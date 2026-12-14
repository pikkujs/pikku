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
