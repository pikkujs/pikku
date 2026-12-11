import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

/**
 * A batch of independent shards run concurrently, where one shard is rigged to
 * fail.
 *
 * The question is what a `Promise.all` over `workflow.do` does to the siblings
 * of a failing branch: whether the healthy shards that were already in flight
 * are recorded as succeeded, and whether they are re-executed when the run is
 * retried. Concurrency is where step bookkeeping is most likely to race, so
 * the ledger — not the return value — is the thing worth asserting on.
 */
export const chaosFanoutWorkflow = pikkuWorkflowFunc<
  {
    batchId: string
    shards: number
    /** Zero-based index of the shard rigged to fail; -1 for none. */
    poisonShard?: number
    shardDelayMs?: number
    /** Shards whose first attempt stalls this long, so a kill finds them in flight. */
    slowShards?: number[]
    slowShardDelayMs?: number
    /** Retries granted to each shard, so a poisoned one burns attempts. */
    shardRetries?: number
  },
  { batchId: string; completed: number; attempts: number[] }
>({
  auth: false,
  expose: true,
  func: async ({}, data, { workflow }) => {
    const plan = await workflow.do('Plan shards', 'chaosShardPlan', {
      shards: data.shards,
      poisonShard: data.poisonShard,
      shardDelayMs: data.shardDelayMs,
      slowShards: data.slowShards,
      slowShardDelayMs: data.slowShardDelayMs,
    })

    const results = await Promise.all(
      plan.shards.map((shard) =>
        workflow.do(
          `Process shard ${shard.index}`,
          'chaosStep',
          {
            key: `shard:${data.batchId}:${shard.index}`,
            delayMs: shard.delayMs,
            delayAttemptsBelow: shard.delayAttemptsBelow,
            failAlways: shard.failAlways,
            echo: `${data.batchId}/${shard.index}`,
          },
          { retries: data.shardRetries, retryDelay: '1s' }
        )
      )
    )

    return {
      batchId: data.batchId,
      completed: results.length,
      attempts: results.map((r) => r.attempt),
    }
  },
  tags: ['chaos', 'parallel'],
})
