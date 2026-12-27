import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import Redis from 'ioredis-mock'
import { defineServiceTests } from '@pikku/test'
import { WORKFLOW_STATUSES } from '@pikku/core/workflow'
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
    // Left alone for longer than the cancelled grace period.
    await redis.hset(
      `${KEY_PREFIX}:run:${runId}`,
      'updatedAt',
      String(Date.now() - 60 * 60 * 1000)
    )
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
    const page = index.runsBeforePage.bind(index)
    index.runsBeforePage = async (...args: unknown[]) => {
      const selected = await page(...args)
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

  const seed = async (
    redis: any,
    id: string,
    workflow: string,
    status: string,
    fields: Record<string, number> = {}
  ) => {
    const createdAt = fields.createdAt ?? Date.now()
    await redis.hset(`${KEY_PREFIX}:run:${id}`, {
      id,
      workflow,
      status,
      createdAt: String(createdAt),
      updatedAt: String(fields.updatedAt ?? createdAt),
    })
    const set = `${KEY_PREFIX}:summary:${workflow}:status:${status}`
    await redis.zadd(set, createdAt, id)
    await redis.zadd(`${set}:updated`, fields.updatedAt ?? createdAt, id)
    await redis.zadd(`${set}:duration`, fields.duration ?? 0, id)
  }

  test('clearRuns clears each page before reading the next, and pages past runs it leaves', async () => {
    const { redis, runService } = await harness({ selectBatch: 3 })
    for (let i = 0; i < 7; i++) {
      await seed(redis, `done${i}`, 'wf', 'completed', { createdAt: longAgo })
    }
    // Cancelled moments ago: inside the grace period, so left behind.
    for (let i = 0; i < 2; i++) {
      await seed(redis, `fresh${i}`, 'wf', 'cancelled', {
        createdAt: longAgo,
        updatedAt: Date.now(),
      })
    }
    const pages: string[][] = []
    const index = (runService as any).index
    const page = index.runsBeforePage.bind(index)
    index.runsBeforePage = async (...args: unknown[]) => {
      const read = await page(...args)
      pages.push(read.map((entry: { id: string }) => entry.id))
      return read
    }
    const deleted = await runService.clearRuns({
      workflowName: 'wf',
      olderThan: day,
    })
    assert.equal(deleted, 7)
    for (let i = 0; i < 2; i++) {
      assert.ok(await redis.exists(`${KEY_PREFIX}:run:fresh${i}`))
    }
    // Every run was read once, completed (3, 3, 1) then the two left behind.
    assert.deepEqual(
      pages.flat().filter((id) => id.startsWith('done')).length,
      7
    )
    assert.equal(
      new Set(pages.flat()).size,
      pages.flat().length,
      'no run read twice'
    )
  })

  test('clearRuns advances past more left-behind runs than one batch', async () => {
    const { redis, runService } = await harness({ selectBatch: 3 })
    for (let i = 0; i < 4; i++) {
      await seed(redis, `fresh${i}`, 'wf', 'cancelled', {
        createdAt: longAgo + i,
        updatedAt: Date.now(),
      })
    }
    // Old enough, and after them in the set: reachable only by paging on.
    for (let i = 0; i < 2; i++) {
      await seed(redis, `late${i}`, 'wf', 'cancelled', {
        createdAt: longAgo + 10 + i,
        updatedAt: Date.now() - 60 * 60 * 1000,
      })
    }
    const pages: string[][] = []
    const index = (runService as any).index
    const page = index.runsBeforePage.bind(index)
    index.runsBeforePage = async (...args: unknown[]) => {
      const read = await page(...args)
      pages.push(read.map((entry: { id: string }) => entry.id))
      return read
    }
    const deleted = await Promise.race([
      runService.clearRuns({ workflowName: 'wf', olderThan: day }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('clearRuns did not return')), 3000)
      ),
    ])
    assert.equal(deleted, 2)
    assert.deepEqual(
      pages.filter((read) => read.length > 0),
      [
        ['fresh0', 'fresh1', 'fresh2'],
        ['fresh3', 'late0', 'late1'],
      ]
    )
    for (let i = 0; i < 4; i++) {
      assert.ok(await redis.exists(`${KEY_PREFIX}:run:fresh${i}`))
    }
  })

  test('clearRuns leaves a cancelled run inside the grace period, even if it is touched after selection', async () => {
    const { redis, workflowService, runService } = await harness()
    const old = await workflowService.createRun('wf', {}, false, 'h', wire)
    await workflowService.updateRunStatus(old, 'cancelled')
    await backdate(redis, old, 'wf')
    const fresh = await workflowService.createRun('wf', {}, false, 'h', wire)
    await workflowService.updateRunStatus(fresh, 'cancelled')
    await backdate(redis, fresh, 'wf')
    await redis.hset(
      `${KEY_PREFIX}:run:${fresh}`,
      'updatedAt',
      String(Date.now())
    )
    assert.equal(
      await runService.clearRuns({ workflowName: 'wf', olderThan: day }),
      1
    )
    assert.equal(await runService.getRun(old), null)
    assert.ok(await runService.getRun(fresh))

    // Touched again between selection and the script: the script refuses it.
    const late = await workflowService.createRun('wf', {}, false, 'h', wire)
    await workflowService.updateRunStatus(late, 'cancelled')
    await backdate(redis, late, 'wf')
    const owned = (runService as any).ownedSteps.bind(runService)
    ;(runService as any).ownedSteps = async (...args: unknown[]) => {
      const steps = await owned(...args)
      await redis.hset(
        `${KEY_PREFIX}:run:${late}`,
        'updatedAt',
        String(Date.now())
      )
      return steps
    }
    assert.equal(
      await runService.clearRuns({ workflowName: 'wf', olderThan: day }),
      0
    )
    assert.ok(await runService.getRun(late))
  })

  const pageThrough = async (
    runService: RedisWorkflowRunService,
    options: Record<string, unknown>
  ) => {
    const ids: string[] = []
    let cursor: string | null | undefined
    do {
      const page = await runService.listRunPage({
        workflowName: 'wf',
        ...options,
        cursor: cursor ?? undefined,
      } as any)
      ids.push(...page.rows.map((row) => row.id))
      cursor = page.nextCursor
    } while (cursor)
    return ids
  }

  test('a continuation across statuses tied on the score reads a page of each set, not the tie', async () => {
    const { redis, runService } = await harness()
    for (let i = 0; i < 30; i++) {
      const n = String(i).padStart(2, '0')
      await seed(redis, `a${n}`, 'wf', 'running', { duration: 5 })
      await seed(redis, `b${n}`, 'wf', 'completed', { duration: 5 })
    }
    const replies: number[] = []
    const real = redis.eval.bind(redis)
    redis.eval = async (...args: unknown[]) => {
      const reply = await real(...args)
      replies.push(reply.length / 2)
      return reply
    }
    const tieReads: string[] = []
    for (const command of ['zcount', 'zrangebyscore', 'zrevrangebyscore']) {
      const original = redis[command].bind(redis)
      redis[command] = (...args: any[]) => {
        if (String(args[0]).endsWith(':duration')) tieReads.push(command)
        return original(...args)
      }
    }
    const sort = { column: 'duration', direction: 'desc' }
    const ids = await pageThrough(runService, { sort, limit: 10 })
    assert.equal(ids.length, 60)
    assert.equal(new Set(ids).size, 60)
    // Descending by (score, id): every b before every a.
    assert.deepEqual(ids, [...ids].sort().reverse())
    assert.ok(replies.length > 0)
    assert.ok(
      replies.every((read) => read <= 11),
      `each continuation read at most limit + 1 members: ${replies}`
    )
    // Only the first page reads a set by score; no continuation does.
    assert.ok(
      tieReads.every((command) => command !== 'zcount'),
      'a tie is never counted'
    )
    assert.equal(
      tieReads.length,
      WORKFLOW_STATUSES.length,
      'one read per status, on the first page only'
    )
  })

  test('ties are ordered by the UTF-8 bytes of the id, as Redis orders them', async () => {
    const { redis, runService } = await harness()
    // JS string order: a, 😀, \uE000. Byte order: a, \uE000, 😀.
    const ids = ['a', '\uE000', '😀']
    for (const [i, id] of ids.entries()) {
      await seed(redis, id, 'wf', i === 1 ? 'completed' : 'running', {
        duration: 7,
      })
    }
    for (const direction of ['asc', 'desc']) {
      const sort = { column: 'duration', direction }
      const expected = ['a', '\uE000', '😀']
      if (direction === 'desc') expected.reverse()
      for (const limit of [1, 2]) {
        assert.deepEqual(
          await pageThrough(runService, { sort, limit }),
          expected
        )
      }
    }
  })

  test('a cursor whose score is not a number is refused before it reaches Redis', async () => {
    const { redis, runService } = await harness()
    await seed(redis, 'x', 'wf', 'running')
    const sort = { column: 'duration' as const, direction: 'desc' as const }
    const evals: unknown[] = []
    const real = redis.eval.bind(redis)
    redis.eval = (...args: unknown[]) => {
      evals.push(args)
      return real(...args)
    }
    const cursor = Buffer.from(
      JSON.stringify(['duration', 'desc', ['x', 'y']])
    ).toString('base64url')
    await assert.rejects(
      () => runService.listRunPage({ workflowName: 'wf', sort, cursor }),
      /cursor/
    )
    assert.equal(evals.length, 0)
  })

  test('a row is listed only under a status the caller asked for, as its hash has it', async () => {
    const { redis, runService } = await harness()
    await seed(redis, 'lag', 'wf', 'running')
    await redis.hset(`${KEY_PREFIX}:run:lag`, 'status', 'completed')
    const page = await runService.listRunPage({
      workflowName: 'wf',
      statuses: ['running'],
    })
    assert.deepEqual(page.rows, [])
  })

  test('a run left in two status sets by a failed index update is listed once, on any page', async () => {
    // The stale membership on either side of the live one, in status order.
    for (const [stale, live] of [
      ['running', 'compensating'],
      ['compensating', 'running'],
    ]) {
      const { redis, runService } = await harness()
      const createdAt = Date.now() - 1000
      await seed(redis, 'twice', 'wf', stale!, { createdAt })
      await seed(redis, 'twice', 'wf', live!, { createdAt })
      await seed(redis, 'before', 'wf', 'completed', {
        createdAt: createdAt + 1,
      })
      await seed(redis, 'after', 'wf', 'completed', {
        createdAt: createdAt - 1,
      })
      for (const sort of [
        undefined,
        { column: 'createdAt', direction: 'asc' },
        { column: 'status', direction: 'asc' },
        { column: 'status', direction: 'desc' },
      ] as const) {
        for (const limit of [1, 2, 50]) {
          const seen: Array<[string, string]> = []
          let cursor: string | undefined
          for (let pages = 0; pages < 10; pages++) {
            const page = await runService.listRunPage({
              workflowName: 'wf',
              sort,
              limit,
              cursor,
            })
            seen.push(
              ...page.rows.map(
                (row) => [row.id, row.status] as [string, string]
              )
            )
            if (!page.nextCursor) break
            cursor = page.nextCursor
          }
          assert.deepEqual(
            seen.sort(),
            [
              ['after', 'completed'],
              ['before', 'completed'],
              ['twice', live!],
            ],
            `stale ${stale}, sort ${JSON.stringify(sort)}, limit ${limit}`
          )
        }
      }
    }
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

const redisUrl = process.env.REDIS_URL

describe(
  'redis workflow tie order on a real server',
  { skip: !redisUrl ? 'REDIS_URL not set' : undefined },
  () => {
    // ioredis-mock sorts tied members in UTF-16 order, Redis by their bytes.
    test('a continuation within one set of tied scores follows byte order', async () => {
      const { Redis: Real } = await import('ioredis')
      const redis: any = new Real(redisUrl!)
      const prefix = `test-${crypto.randomUUID()}`
      try {
        const runService = new RedisWorkflowRunService(redis, prefix)
        const ids = ['\uE000', '😀', 'a', 'ab']
        for (const id of ids) {
          await redis.hset(`${prefix}:run:${id}`, {
            id,
            workflow: 'wf',
            status: 'running',
            createdAt: '1',
            updatedAt: '1',
          })
          await redis.zadd(
            `${prefix}:summary:wf:status:running:duration`,
            3,
            id
          )
          await redis.zadd(`${prefix}:summary:wf:status:running`, 1, id)
        }
        const byBytes = ['a', 'ab', '\uE000', '😀']
        for (const direction of ['asc', 'desc']) {
          for (const limit of [1, 2]) {
            const seen: string[] = []
            let cursor: string | null | undefined
            do {
              const page = await runService.listRunPage({
                workflowName: 'wf',
                limit,
                sort: { column: 'duration', direction },
                cursor: cursor ?? undefined,
              } as any)
              seen.push(...page.rows.map((row) => row.id))
              cursor = page.nextCursor
            } while (cursor)
            assert.deepEqual(
              seen,
              direction === 'asc' ? byBytes : [...byBytes].reverse()
            )
          }
        }
      } finally {
        const keys = await redis.keys(`${prefix}:*`)
        if (keys.length > 0) await redis.del(...keys)
        await redis.quit()
      }
    })
  }
)
