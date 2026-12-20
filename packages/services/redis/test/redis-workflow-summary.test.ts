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
  const harness = async (options?: {
    deleteChunk?: number
    selectBatch?: number
  }) => {
    const redis: any = new Redis()
    await redis.flushall()
    const workflowService = new RedisWorkflowService(redis, {
      keyPrefix: KEY_PREFIX,
      leaseService: new InMemoryLeaseService(),
    })
    const runService = new RedisWorkflowRunService(redis, KEY_PREFIX, options)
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

    // The run moves on after the step keys are collected, just before the
    // script runs, so only the script's own check can save it.
    const evals: string[] = []
    const realEval = redis.eval.bind(redis)
    redis.eval = async (...args: unknown[]) => {
      evals.push(String(args[0]))
      await workflowService.updateRunStatus(runId, 'compensating')
      return realEval(...args)
    }

    const deleted = await runService.clearRuns({
      workflowName: 'wf',
      olderThan: new Date(Date.now() - 24 * 60 * 60 * 1000),
    })
    assert.equal(deleted, 0)
    assert.equal(evals.length, 1, 'the delete script ran')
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

  const longAgo = Date.now() - 10 * 24 * 60 * 60 * 1000
  const day = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const finish = async (
    workflowService: RedisWorkflowService,
    workflow: string,
    runId?: string
  ) => {
    const id = await workflowService.createRun(workflow, {}, false, 'h', wire, {
      runId,
    })
    await workflowService.updateRunStatus(id, 'completed')
    return id
  }
  const summary = async (runService: RedisWorkflowRunService) =>
    runService.getWorkflowSummary({ since: new Date(Date.now() - 60_000) })

  test('clearRuns leaves a run whose id was reused by a newer run or another workflow', async () => {
    const { redis, workflowService, runService } = await harness()
    const old = await finish(workflowService, 'wf')
    const other = await finish(workflowService, 'wf')
    await redis.zadd(`${KEY_PREFIX}:summary:wf:status:completed`, longAgo, old)
    await redis.zadd(
      `${KEY_PREFIX}:summary:wf:status:completed`,
      longAgo,
      other
    )
    await redis.hset(`${KEY_PREFIX}:run:${old}`, 'createdAt', String(longAgo))
    await redis.hset(`${KEY_PREFIX}:run:${other}`, 'createdAt', String(longAgo))

    const index = (runService as any).index
    const runsBefore = index.runsBefore.bind(index)
    index.runsBefore = async (...args: unknown[]) => {
      const selected = await runsBefore(...args)
      await runService.deleteRun(old)
      await finish(workflowService, 'wf', old) // newer than the cutoff
      await runService.deleteRun(other)
      await finish(workflowService, 'other-wf', other) // another workflow
      return selected
    }
    const deleted = await runService.clearRuns({
      workflowName: 'wf',
      olderThan: day,
    })
    assert.equal(deleted, 0)
    assert.equal((await runService.getRun(old))?.workflow, 'wf')
    assert.equal((await runService.getRun(other))?.workflow, 'other-wf')
  })

  test('deleting a run takes only the steps stored with its id, legacy ones by an unambiguous key', async () => {
    const { redis, workflowService, runService } = await harness()
    const outer = await finish(workflowService, 'wf', 'X')
    const inner = await finish(workflowService, 'wf', 'X:1')
    const innerStep = await workflowService.insertStepState(inner, 'a', 'r', {})
    const outerStep = await workflowService.insertStepState(outer, 'b', 'r', {})
    // A step of X from before the run id was stored on steps.
    await redis.hdel(`${KEY_PREFIX}:step:X:b`, 'runId')
    // A step of X:1 from before, whose key also reads as run X, step "1:a".
    await redis.hdel(`${KEY_PREFIX}:step:X:1:a`, 'runId')

    assert.equal(await runService.deleteRun(outer), true)
    assert.equal(await redis.exists(`${KEY_PREFIX}:step:X:b`), 0)
    assert.equal(
      await redis.exists(`${KEY_PREFIX}:step-history:${outerStep.stepId}`),
      0
    )
    assert.equal(await redis.exists(`${KEY_PREFIX}:step:X:1:a`), 1)
    assert.equal(
      await redis.exists(`${KEY_PREFIX}:step-history:${innerStep.stepId}`),
      1
    )
    assert.ok(await runService.getRun(inner))
  })

  test('a run with many steps is deleted in key chunks', async () => {
    // Chunks of 3 over 2 + 2 * 11 keys: the last chunk is a partial one.
    const { redis, workflowService, runService } = await harness({
      deleteChunk: 3,
    })
    const runId = await finish(workflowService, 'wf')
    for (let i = 0; i < 11; i++) {
      await redis.hset(`${KEY_PREFIX}:step:${runId}:s${i}`, {
        runId,
        stepId: `${runId}:s${i}:1`,
      })
      await redis.zadd(`${KEY_PREFIX}:step-history:${runId}:s${i}:1`, 1, 'e')
    }
    assert.equal(await runService.deleteRun(runId), true)
    assert.deepEqual(await redis.keys(`${KEY_PREFIX}:step*`), [])
    assert.equal(await runService.getRun(runId), null)
  })

  test('runsBefore pages through a status set in bounded batches', async () => {
    const { redis, runService } = await harness({ selectBatch: 3 })
    const members: Array<string | number> = []
    for (let i = 0; i < 10; i++) members.push(longAgo + i, `r${i}`)
    members.push(Date.now(), 'recent')
    await redis.zadd(`${KEY_PREFIX}:summary:wf:status:completed`, ...members)
    const reads: unknown[][] = []
    const real = redis.zrangebyscore.bind(redis)
    redis.zrangebyscore = (...args: unknown[]) => {
      reads.push(args)
      return real(...args)
    }
    const ids = await (runService as any).index.runsBefore(
      'wf',
      ['completed', 'completed'],
      day
    )
    assert.deepEqual(
      ids,
      Array.from({ length: 10 }, (_, i) => `r${i}`)
    )
    assert.equal(reads.length, 4, 'ten ids at three a page')
  })

  test('clearRuns leaves a run whose id was recreated with the same workflow and an old createdAt', async () => {
    const { redis, workflowService, runService } = await harness()
    const id = await finish(workflowService, 'wf')
    const set = `${KEY_PREFIX}:summary:wf:status:completed`
    await redis.hset(`${KEY_PREFIX}:run:${id}`, 'createdAt', String(longAgo))
    await redis.zadd(set, longAgo, id)

    // After the keys are collected and before the script runs, the run is
    // replaced by another instance that would pass every other check.
    const owned = (runService as any).ownedSteps.bind(runService)
    ;(runService as any).ownedSteps = async (...args: unknown[]) => {
      const steps = await owned(...args)
      await redis.del(`${KEY_PREFIX}:run:${id}`)
      await finish(workflowService, 'wf', id)
      await redis.hset(
        `${KEY_PREFIX}:run:${id}`,
        'createdAt',
        String(longAgo + 5)
      )
      return steps
    }
    const deleted = await runService.clearRuns({
      workflowName: 'wf',
      olderThan: day,
    })
    assert.equal(deleted, 0)
    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:${id}`, 'createdAt'),
      String(longAgo + 5)
    )
  })

  test('clearRuns counts a run deleted whose index cleanup failed, finishes the batch and reports it', async () => {
    const { redis, workflowService, runService } = await harness()
    const ids = [
      await finish(workflowService, 'wf'),
      await finish(workflowService, 'wf'),
    ]
    for (const id of ids) {
      await redis.hset(`${KEY_PREFIX}:run:${id}`, 'createdAt', String(longAgo))
      await redis.zadd(`${KEY_PREFIX}:summary:wf:status:completed`, longAgo, id)
    }
    const index = (runService as any).index
    index.deleted = async () => {
      throw new Error('index down')
    }
    await assert.rejects(
      () => runService.clearRuns({ workflowName: 'wf', olderThan: day }),
      /deleted 2 runs, but taking 2 off the index failed.*recountStorage/
    )
    for (const id of ids) assert.equal(await runService.getRun(id), null)
  })

  test('a failing command inside an index transaction is an error', async () => {
    const { redis, runService } = await harness()
    await redis.hset(`${KEY_PREFIX}:run:r`, {
      id: 'r',
      workflow: 'wf',
      status: 'running',
    })
    const real = redis.multi.bind(redis)
    redis.multi = () => {
      const multi = real()
      const exec = multi.exec.bind(multi)
      multi.exec = async () => {
        const results = await exec()
        results[0] = [new Error('WRONGTYPE'), null]
        return results
      }
      return multi
    }
    const index = (runService as any).index
    await assert.rejects(
      () => index.created('r', 'wf', Date.now(), 1),
      /1 of \d+ commands failed/
    )
    await assert.rejects(
      () => runService.recountStorage({ workflowName: 'wf' }),
      /undone/
    )
  })

  test('steps written before run ids were stored go to the longest existing run id, live and in recount', async () => {
    const { redis, workflowService, runService } = await harness()
    await workflowService.createRun('wf', {}, false, 'h', wire, {
      runId: 'tenant',
    })
    const runId = await workflowService.createRun('wf', {}, false, 'h', wire, {
      runId: 'tenant:42',
    })
    const step = await workflowService.insertStepState(runId, 'charge', 'r', {})
    await redis.hdel(`${KEY_PREFIX}:step:tenant:42:charge`, 'runId')
    await workflowService.setStepError(step.stepId, new Error('x'.repeat(300)))
    // Live write: the failure and the bytes went to tenant:42.
    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:tenant`, 'failedStep'),
      null
    )
    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:tenant:42`, 'failedStep'),
      'charge'
    )
    await workflowService.updateRunStatus(runId, 'failed')

    await redis.hdel(`${KEY_PREFIX}:run:tenant:42`, 'failedStep')
    await runService.recountStorage({ workflowName: 'wf' })
    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:tenant:42`, 'failedStep'),
      'charge'
    )
    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:tenant`, 'failedStep'),
      null
    )
    assert.ok(
      Number(await redis.hget(`${KEY_PREFIX}:run:tenant:42`, 'storedBytes')) >=
        300
    )
    assert.ok(
      Number(await redis.hget(`${KEY_PREFIX}:run:tenant`, 'storedBytes')) < 100
    )
  })

  test('recount rebuilds one workflow: stale entries go, other workflows stay, the failed step and enrolment are kept', async () => {
    const { redis, workflowService, runService } = await harness()
    const failed = await workflowService.createRun('wf', {}, false, 'h', wire)
    const step = await workflowService.insertStepState(
      failed,
      'charge',
      'r',
      {}
    )
    await workflowService.setStepError(step.stepId, new Error('x'))
    await workflowService.updateRunStatus(failed, 'failed')
    await finish(workflowService, 'wf')
    await finish(workflowService, 'other')
    // Stale: listed as running though it has failed, and a run that is gone.
    await redis.zadd(
      `${KEY_PREFIX}:summary:wf:status:running`,
      Date.now(),
      failed
    )
    await redis.zadd(
      `${KEY_PREFIX}:summary:wf:status:running`,
      Date.now(),
      'gone'
    )
    await redis.zadd(
      `${KEY_PREFIX}:summary:wf:status:running:updated`,
      Date.now(),
      'gone'
    )
    // Legacy: no failedStep on the run, a leftover failed-step membership.
    await redis.hdel(`${KEY_PREFIX}:run:${failed}`, 'failedStep', 'counted')
    await redis.zadd(
      `${KEY_PREFIX}:summary:wf:failed-step:old`,
      Date.now(),
      'gone'
    )
    await redis.sadd(`${KEY_PREFIX}:summary:wf:failed-steps`, 'old')
    const otherBefore = await redis.zrange(
      `${KEY_PREFIX}:summary:other:status:completed`,
      0,
      -1
    )

    await runService.recountStorage({ workflowName: 'wf' })

    assert.deepEqual(
      await redis.zrange(`${KEY_PREFIX}:summary:wf:status:running`, 0, -1),
      []
    )
    assert.deepEqual(
      await redis.zrange(
        `${KEY_PREFIX}:summary:wf:status:running:updated`,
        0,
        -1
      ),
      []
    )
    assert.equal(
      await redis.exists(`${KEY_PREFIX}:summary:wf:failed-step:old`),
      0
    )
    assert.deepEqual(
      await redis.smembers(`${KEY_PREFIX}:summary:wf:failed-steps`),
      ['charge']
    )
    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:${failed}`, 'failedStep'),
      'charge'
    )
    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:${failed}`, 'counted'),
      '1'
    )
    assert.deepEqual(
      await redis.zrange(`${KEY_PREFIX}:summary:other:status:completed`, 0, -1),
      otherBefore
    )

    // The persisted failedStep lets a delete take the membership off.
    await runService.deleteRun(failed)
    assert.deepEqual(
      await redis.zrange(`${KEY_PREFIX}:summary:wf:failed-step:charge`, 0, -1),
      []
    )
  })

  test('deleting a run that was never counted takes off its bytes but not a run', async () => {
    const { redis, workflowService, runService } = await harness()
    const legacy = await finish(workflowService, 'wf')
    await finish(workflowService, 'wf')
    // Written before the indexes: not counted, then gains tracked bytes.
    await redis.hdel(`${KEY_PREFIX}:run:${legacy}`, 'counted', 'storedBytes')
    await (runService as any).index.addToRun(legacy, 40)
    const before = await redis.hgetall(`${KEY_PREFIX}:storage:wf`)
    await runService.deleteRun(legacy)
    const after = await redis.hgetall(`${KEY_PREFIX}:storage:wf`)
    assert.equal(after.runs, before.runs)
    assert.equal(Number(after.bytes), Number(before.bytes) - 40)
  })

  test('a step outcome of a run id with colons is counted on that run, before any recount', async () => {
    const { redis, workflowService, runService } = await harness()
    await workflowService.createRun('wf', {}, false, 'h', wire, {
      runId: 'tenant',
    })
    const runId = await workflowService.createRun('wf', {}, false, 'h', wire, {
      runId: 'tenant:42',
    })
    const step = await workflowService.insertStepState(runId, 'charge', 'r', {})
    await workflowService.setStepError(step.stepId, new Error('x'.repeat(300)))
    await workflowService.updateRunStatus(runId, 'failed')

    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:tenant`, 'failedStep'),
      null
    )
    assert.equal(
      await redis.hget(`${KEY_PREFIX}:run:tenant:42`, 'failedStep'),
      'charge'
    )
    const [live] = await summary(runService)
    assert.deepEqual(
      live!.failedSteps?.map((f) => f.stepName),
      ['charge']
    )
    assert.ok(
      Number(await redis.hget(`${KEY_PREFIX}:run:tenant:42`, 'storedBytes')) >=
        600
    )
  })

  test('paging through tied scores resumes by rank, and past a cursor member that is gone', async () => {
    const { redis, workflowService, runService } = await harness()
    const ids: string[] = []
    for (let i = 0; i < 25; i++) {
      ids.push(await workflowService.createRun('wf', {}, false, 'h', wire))
    }
    const sort = { column: 'duration' as const, direction: 'desc' as const }
    const seen: string[] = []
    let cursor: string | null | undefined
    let pages = 0
    let tied = 0
    const zcount = redis.zcount.bind(redis)
    redis.zcount = async (...args: unknown[]) => {
      if (String(args[0]).endsWith('running:duration')) tied++
      return zcount(...args)
    }
    do {
      const page = await runService.listRunPage({
        workflowName: 'wf',
        limit: 10,
        sort,
        cursor: cursor ?? undefined,
      })
      seen.push(...page.rows.map((row) => row.id))
      cursor = page.nextCursor
      pages++
    } while (cursor)
    assert.equal(new Set(seen).size, 25)
    assert.equal(pages, 3)
    // The tied set is never counted: every page resumed by rank.
    assert.equal(tied, 0)

    // Resume past a cursor whose member has been deleted.
    const first = await runService.listRunPage({
      workflowName: 'wf',
      limit: 10,
      sort,
    })
    const last = first.rows[first.rows.length - 1]!.id
    await redis.zrem(`${KEY_PREFIX}:summary:wf:status:running:duration`, last)
    const rest = await runService.listRunPage({
      workflowName: 'wf',
      limit: 50,
      sort,
      cursor: first.nextCursor!,
    })
    const expected = new Set(
      ids.filter((id) => !first.rows.some((row) => row.id === id))
    )
    expected.delete(last)
    assert.deepEqual(new Set(rest.rows.map((row) => row.id)), expected)
  })

  test("a page row is the requested workflow's run, not a reused id of another", async () => {
    const { redis, workflowService, runService } = await harness()
    const id = await workflowService.createRun('a', {}, false, 'h', wire)
    await workflowService.createRun('a', {}, false, 'h', wire)
    await redis.del(`${KEY_PREFIX}:run:${id}`) // stale entry, run gone
    let page = await runService.listRunPage({ workflowName: 'a' })
    assert.equal(page.rows.length, 1)
    await redis.hset(`${KEY_PREFIX}:run:${id}`, {
      id,
      workflow: 'b',
      status: 'running',
      createdAt: String(Date.now()),
    })
    page = await runService.listRunPage({ workflowName: 'a' })
    assert.equal(page.rows.length, 1)
  })

  test('updatedAt and duration scores follow the hash on a state write and on a same-status write', async () => {
    const { redis, workflowService, runService } = await harness()
    const a = await workflowService.createRun('wf', {}, false, 'h', wire)
    await new Promise((resolve) => setTimeout(resolve, 5))
    const b = await workflowService.createRun('wf', {}, false, 'h', wire)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await workflowService.updateRunState(a, 'k', 1)
    const sort = { column: 'updatedAt' as const, direction: 'desc' as const }
    let page = await runService.listRunPage({ workflowName: 'wf', sort })
    assert.deepEqual(
      page.rows.map((row) => row.id),
      [a, b]
    )
    const stored = Number(
      await redis.hget(`${KEY_PREFIX}:run:${a}`, 'updatedAt')
    )
    assert.equal(
      Number(
        await redis.zscore(`${KEY_PREFIX}:summary:wf:status:running:updated`, a)
      ),
      stored
    )
    const created = Number(
      await redis.hget(`${KEY_PREFIX}:run:${a}`, 'createdAt')
    )
    assert.equal(
      Number(
        await redis.zscore(
          `${KEY_PREFIX}:summary:wf:status:running:duration`,
          a
        )
      ),
      stored - created
    )

    await new Promise((resolve) => setTimeout(resolve, 5))
    await workflowService.updateRunStatus(b, 'running') // same status
    page = await runService.listRunPage({ workflowName: 'wf', sort })
    assert.deepEqual(
      page.rows.map((row) => row.id),
      [b, a]
    )
    assert.equal(
      Number(
        await redis.zscore(`${KEY_PREFIX}:summary:wf:status:running:updated`, b)
      ),
      Number(await redis.hget(`${KEY_PREFIX}:run:${b}`, 'updatedAt'))
    )
  })
})
