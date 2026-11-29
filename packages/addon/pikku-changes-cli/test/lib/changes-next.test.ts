import { describe, test } from 'node:test'
import assert from 'node:assert'
import {
  BackendAuthError,
  HELD_MARGIN_MS,
  MAX_CONSECUTIVE_FAILURES,
  SAFETY_POLL_MS,
  claimable,
  waitForNext,
  type NextOptions,
} from '../../src/lib/changes-next.js'
import type { ChangesRPC } from '../../src/lib/types.js'
import type { ChangeEvents } from '../../src/lib/change-events.js'

const NOW = Date.parse('2026-09-29T12:00:00Z')

const change = (overrides: Record<string, unknown> = {}) => ({
  changeId: 'chg_1',
  shortId: '1',
  title: 'Make the total stand out',
  status: 'ready',
  groupId: null,
  route: '/checkout',
  held: false,
  createdAt: new Date(NOW - 5 * 60_000).toISOString(),
  ...overrides,
})

const group = (overrides: Record<string, unknown> = {}) => ({
  groupId: 'grp_1',
  title: 'Checkout pass',
  claimedBy: 'someone-else',
  claimExpiresAt: new Date(NOW + 10 * 60_000).toISOString(),
  ...overrides,
})

type Handler = (data: any) => unknown

/**
 * An rpc whose `listChanges` answers come off a queue, one per poll, with the
 * last answer repeating — a queue that never empties is what a quiet project
 * looks like.
 */
const fakeRpc = (lists: unknown[], handlers: Record<string, Handler> = {}) => {
  const calls: { name: string; data: any }[] = []
  let polls = 0
  const rpc = {
    invoke: async (name: string, data: any) => {
      calls.push({ name, data })
      if (name === 'listChanges') {
        const next = lists[Math.min(polls++, lists.length - 1)]
        if (next instanceof Error) throw next
        return next
      }
      const handler = handlers[name]
      if (!handler) throw new Error(`unexpected rpc ${name}`)
      return handler(data)
    },
  } as unknown as ChangesRPC
  return { rpc, calls }
}

const fakeClock = () => {
  let now = NOW
  const sleeps: number[] = []
  return {
    sleeps,
    clock: {
      now: () => now,
      sleep: async (ms: number) => {
        sleeps.push(ms)
        now += ms
      },
    },
  }
}

const options = (overrides: Partial<NextOptions> = {}): NextOptions => ({
  projectId: 'proj_1',
  claim: false,
  leaseMinutes: 30,
  intervalMs: 15_000,
  timeoutMs: null,
  once: false,
  ...overrides,
})

const httpError = (status: number, message = 'nope') =>
  Object.assign(new Error(message), { status })

const empty = { changes: [], groups: [] }

describe('waitForNext', () => {
  test('never returns a backlogged change and keeps waiting', async () => {
    const list = { changes: [change({ status: 'backlog' })], groups: [] }
    assert.deepStrictEqual(claimable(list as any, NOW), [])
    const { rpc } = fakeRpc([list])
    const { clock } = fakeClock()
    const result = await waitForNext(rpc, options({ timeoutMs: 30_000 }), clock)
    assert.strictEqual(result.outcome, 'timeout')
  })

  test('never offers a change that is waiting for a person to approve it', async () => {
    const list = {
      changes: [change({ source: 'system', awaitingApproval: true })],
      groups: [],
    }
    assert.deepStrictEqual(claimable(list as any, NOW), [])
    const approved = {
      changes: [change({ source: 'system', awaitingApproval: false })],
      groups: [],
    }
    assert.strictEqual(claimable(approved as any, NOW).length, 1)
    const { rpc, calls } = fakeRpc([list])
    const result = await waitForNext(
      rpc,
      options({ claim: true, timeoutMs: 30_000 }),
      fakeClock().clock
    )
    assert.strictEqual(result.outcome, 'timeout')
    assert.ok(!calls.some((c) => c.name === 'claimChanges'))
  })

  test('returns straight away when something is claimable', async () => {
    const { rpc, calls } = fakeRpc([{ changes: [change()], groups: [] }])
    const { clock, sleeps } = fakeClock()
    const result = await waitForNext(rpc, options(), clock)
    assert.strictEqual(result.outcome, 'ready')
    assert.deepStrictEqual(
      result.changes.map((c) => c.changeId),
      ['chg_1']
    )
    assert.deepStrictEqual(sleeps, [])
    assert.strictEqual(calls.length, 1)
  })

  test('asks for held items too, so it can see when they become claimable', async () => {
    const { rpc, calls } = fakeRpc([{ changes: [change()], groups: [] }])
    await waitForNext(
      rpc,
      options({ stageId: 'stage_dev', route: '/checkout' }),
      fakeClock().clock
    )
    const list = calls[0]!.data
    assert.strictEqual(list.pickupOnly, false)
    assert.strictEqual(list.stageId, 'stage_dev')
    assert.strictEqual(list.route, '/checkout')
    assert.deepStrictEqual(list.status, ['ready', 'in_progress'])
  })

  test('waits out the grace window instead of returning a held item', async () => {
    const { rpc } = fakeRpc([
      { changes: [change({ held: true })], groups: [] },
      { changes: [change({ held: false })], groups: [] },
    ])
    const { clock, sleeps } = fakeClock()
    const result = await waitForNext(rpc, options(), clock)
    assert.strictEqual(result.outcome, 'ready')
    assert.deepStrictEqual(sleeps, [15_000])
  })

  test('sleeps only until the soonest held item becomes claimable', async () => {
    const heldUntil = new Date(NOW + 4_000).toISOString()
    const { rpc } = fakeRpc([
      { changes: [change({ held: true, heldUntil })], groups: [] },
      { changes: [change({ held: false, heldUntil: null })], groups: [] },
    ])
    const { clock, sleeps } = fakeClock()
    const result = await waitForNext(rpc, options(), clock)
    assert.strictEqual(result.outcome, 'ready')
    assert.deepStrictEqual(sleeps, [4_000 + HELD_MARGIN_MS])
  })

  test('a lease ending later than the interval does not stretch the sleep', async () => {
    const heldUntil = new Date(NOW + 10 * 60_000).toISOString()
    const { rpc } = fakeRpc([
      {
        changes: [change({ status: 'ready', groupId: 'grp_1', heldUntil })],
        groups: [group()],
      },
      { changes: [change()], groups: [] },
    ])
    const { clock, sleeps } = fakeClock()
    await waitForNext(rpc, options(), clock)
    assert.deepStrictEqual(sleeps, [15_000])
  })

  test('skips items inside a live lease, its own included', async () => {
    const { rpc } = fakeRpc([
      {
        changes: [
          change({ status: 'ready', groupId: 'grp_1' }),
          change({ changeId: 'chg_2', status: 'ready', groupId: 'grp_2' }),
        ],
        groups: [
          group(),
          group({ groupId: 'grp_2', claimedBy: 'claude-code' }),
        ],
      },
    ])
    const result = await waitForNext(
      rpc,
      options({ once: true, claimedBy: 'claude-code' }),
      fakeClock().clock
    )
    assert.strictEqual(result.outcome, 'timeout')
  })

  test('picks up a claimed item whose lease has lapsed', async () => {
    const { rpc } = fakeRpc([
      {
        changes: [change({ status: 'ready', groupId: 'grp_1' })],
        groups: [
          group({ claimExpiresAt: new Date(NOW - 60_000).toISOString() }),
        ],
      },
    ])
    const result = await waitForNext(rpc, options(), fakeClock().clock)
    assert.strictEqual(result.changes.length, 1)
  })

  test('an in-progress change is claimable only once its lease has lapsed', async () => {
    const live = {
      changes: [change({ status: 'in_progress', groupId: 'grp_1' })],
      groups: [group()],
    }
    assert.deepStrictEqual(claimable(live as any, NOW), [])
    const lapsed = {
      changes: [change({ status: 'in_progress', groupId: 'grp_1' })],
      groups: [group({ claimExpiresAt: new Date(NOW - 60_000).toISOString() })],
    }
    assert.strictEqual(claimable(lapsed as any, NOW).length, 1)
    const orphan = {
      changes: [change({ status: 'in_progress', groupId: null })],
      groups: [],
    }
    assert.strictEqual(claimable(orphan as any, NOW).length, 1)
  })

  test('next surfaces an abandoned in-progress change', async () => {
    const { rpc } = fakeRpc([
      {
        changes: [change({ status: 'in_progress', groupId: 'grp_1' })],
        groups: [
          group({ claimExpiresAt: new Date(NOW - 60_000).toISOString() }),
        ],
      },
    ])
    const result = await waitForNext(rpc, options(), fakeClock().clock)
    assert.strictEqual(result.outcome, 'ready')
    assert.deepStrictEqual(
      result.changes.map((c) => c.changeId),
      ['chg_1']
    )
  })

  test('times out with nothing, never sleeping past the deadline', async () => {
    const { rpc } = fakeRpc([empty])
    const { clock, sleeps } = fakeClock()
    const result = await waitForNext(rpc, options({ timeoutMs: 40_000 }), clock)
    assert.strictEqual(result.outcome, 'timeout')
    assert.deepStrictEqual(sleeps, [15_000, 15_000, 10_000])
  })

  test('--once checks a single time', async () => {
    const { rpc, calls } = fakeRpc([empty])
    const { clock, sleeps } = fakeClock()
    const result = await waitForNext(rpc, options({ once: true }), clock)
    assert.strictEqual(result.outcome, 'timeout')
    assert.strictEqual(calls.length, 1)
    assert.deepStrictEqual(sleeps, [])
  })

  test('--claim takes what it found as one group', async () => {
    const claimed = {
      group: group({ claimedBy: 'claude-code' }),
      changes: [change({ status: 'ready', groupId: 'grp_1' })],
    }
    const { rpc, calls } = fakeRpc(
      [{ changes: [change(), change({ changeId: 'chg_2' })], groups: [] }],
      { claimChanges: () => claimed }
    )
    const result = await waitForNext(
      rpc,
      options({ claim: true, claimedBy: 'claude-code' }),
      fakeClock().clock
    )
    const claim = calls.find((call) => call.name === 'claimChanges')!.data
    assert.deepStrictEqual(claim.changeIds, ['chg_1', 'chg_2'])
    assert.strictEqual(claim.claimedBy, 'claude-code')
    assert.strictEqual(claim.title, 'Changes on /checkout')
    assert.strictEqual(result.claimed, claimed)
  })

  test('--claim that loses the race keeps waiting', async () => {
    let attempts = 0
    const { rpc } = fakeRpc([{ changes: [change()], groups: [] }], {
      claimChanges: () => {
        attempts++
        if (attempts === 1)
          throw httpError(409, 'no claimable items in that set')
        return { group: group(), changes: [change()] }
      },
    })
    const { clock, sleeps } = fakeClock()
    const result = await waitForNext(
      rpc,
      options({ claim: true, claimedBy: 'claude-code' }),
      clock
    )
    assert.strictEqual(attempts, 2)
    assert.deepStrictEqual(sleeps, [15_000])
    assert.ok(result.claimed)
  })

  describe('answers', () => {
    const answeredList = {
      changes: [change({ status: 'in_progress', groupId: 'grp_1' })],
      groups: [group({ claimedBy: 'claude-code' })],
    }
    const thread = (...authors: string[]) => ({
      thread: authors.map((authorKind) => ({ authorKind })),
    })

    test('wake the claimant whose question was answered', async () => {
      const { rpc, calls } = fakeRpc([answeredList], {
        getChange: () => thread('agent', 'user'),
      })
      const result = await waitForNext(
        rpc,
        options({ claimedBy: 'claude-code' }),
        fakeClock().clock
      )
      assert.deepStrictEqual(calls[0]!.data.status, ['ready', 'in_progress'])
      assert.deepStrictEqual(
        result.answered.map((c) => c.changeId),
        ['chg_1']
      )
    })

    test('stop counting once the agent has replied', async () => {
      const { rpc } = fakeRpc([answeredList], {
        getChange: () => thread('agent', 'user', 'agent'),
      })
      const result = await waitForNext(
        rpc,
        options({ claimedBy: 'claude-code', once: true }),
        fakeClock().clock
      )
      assert.strictEqual(result.outcome, 'timeout')
    })

    test('belong to whoever holds the group', async () => {
      const { rpc } = fakeRpc([answeredList], {
        getChange: () => thread('agent', 'user'),
      })
      const result = await waitForNext(
        rpc,
        options({ claimedBy: 'another-agent', once: true }),
        fakeClock().clock
      )
      assert.strictEqual(result.outcome, 'timeout')
    })
  })

  describe('failures', () => {
    test('a network blip backs off and carries on', async () => {
      const { rpc } = fakeRpc([
        new TypeError('fetch failed'),
        httpError(503),
        { changes: [change()], groups: [] },
      ])
      const { clock, sleeps } = fakeClock()
      const result = await waitForNext(rpc, options(), clock)
      assert.strictEqual(result.outcome, 'ready')
      assert.deepStrictEqual(sleeps, [15_000, 30_000])
    })

    test('a refused session stops at once with its own error', async () => {
      const { rpc } = fakeRpc([httpError(401, 'Unauthorized')])
      const { clock, sleeps } = fakeClock()
      await assert.rejects(
        waitForNext(rpc, options(), clock),
        (error: unknown) =>
          error instanceof BackendAuthError &&
          /pikku cloud login/.test(error.message)
      )
      assert.deepStrictEqual(sleeps, [])
    })

    test('an outage that does not end gives up', async () => {
      const { rpc, calls } = fakeRpc([new TypeError('fetch failed')])
      await assert.rejects(
        waitForNext(rpc, options(), fakeClock().clock),
        /Gave up after 8 failed attempts/
      )
      assert.strictEqual(calls.length, MAX_CONSECUTIVE_FAILURES)
    })

    test('a request the server rejects is not retried', async () => {
      const { rpc, calls } = fakeRpc([httpError(400, 'bad stage')])
      await assert.rejects(
        waitForNext(rpc, options(), fakeClock().clock),
        /bad stage/
      )
      assert.strictEqual(calls.length, 1)
    })
  })

  describe('change events', () => {
    const fakeEvents = (live: boolean) => {
      let wake: () => void = () => {}
      const events: ChangeEvents & { fire: () => void; closed: boolean } = {
        live,
        closed: false,
        next: () => new Promise<void>((resolve) => (wake = resolve)),
        close() {
          this.closed = true
        },
        fire: () => wake(),
      }
      return events
    }

    const stalledClock = () => {
      const sleeps: number[] = []
      return {
        sleeps,
        clock: {
          now: () => NOW,
          sleep: (ms: number, signal?: AbortSignal) => {
            sleeps.push(ms)
            return new Promise<void>((resolve) =>
              signal?.addEventListener('abort', () => resolve(), { once: true })
            )
          },
        },
      }
    }

    test('an event wakes it early and it re-reads the list', async () => {
      const { rpc, calls } = fakeRpc([
        empty,
        { changes: [change()], groups: [] },
      ])
      const { clock, sleeps } = stalledClock()
      const events = fakeEvents(true)
      const waiting = waitForNext(rpc, options(), clock, () => {}, events)
      await new Promise((resolve) => setTimeout(resolve, 5))
      events.fire()
      const result = await waiting
      assert.strictEqual(result.outcome, 'ready')
      assert.strictEqual(
        calls.filter((call) => call.name === 'listChanges').length,
        2
      )
      assert.deepStrictEqual(sleeps, [SAFETY_POLL_MS])
    })

    test('while subscribed it still polls, on the slow safety interval', async () => {
      const { rpc } = fakeRpc([empty, { changes: [change()], groups: [] }])
      const { clock, sleeps } = fakeClock()
      await waitForNext(rpc, options(), clock, () => {}, fakeEvents(true))
      assert.deepStrictEqual(sleeps, [SAFETY_POLL_MS])
    })

    test('a held item still wakes it before the safety poll', async () => {
      const heldUntil = new Date(NOW + 30_000).toISOString()
      const { rpc } = fakeRpc([
        { changes: [change({ held: true, heldUntil })], groups: [] },
        { changes: [change()], groups: [] },
      ])
      const { clock, sleeps } = fakeClock()
      await waitForNext(rpc, options(), clock, () => {}, fakeEvents(true))
      assert.deepStrictEqual(sleeps, [30_000 + HELD_MARGIN_MS])
    })

    test('with the stream down it falls back to the poll interval', async () => {
      const { rpc } = fakeRpc([empty, { changes: [change()], groups: [] }])
      const { clock, sleeps } = fakeClock()
      await waitForNext(rpc, options(), clock, () => {}, fakeEvents(false))
      assert.deepStrictEqual(sleeps, [15_000])
    })
  })
})
