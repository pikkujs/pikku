import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { defineServiceTests } from '../../src/index.js'
import {
  InMemoryLeaseService,
  holdLease,
  type Lease,
} from '@pikku/core/services'

defineServiceTests({
  name: 'in-memory',
  services: { leaseService: async () => new InMemoryLeaseService() },
})

/** A store whose refresh throws for as long as `down` is set. */
class UnreachableLeaseService extends InMemoryLeaseService {
  down = false
  refreshes = 0

  async refresh(lease: Lease, ttlMs: number) {
    this.refreshes++
    if (this.down) throw new Error('store unreachable')
    return super.refresh(lease, ttlMs)
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('holdLease when refreshing throws', () => {
  test('a store that is briefly unreachable does not cost the lease', async () => {
    const leases = new UnreachableLeaseService()
    const result = await holdLease(
      leases,
      'stage',
      async (_lease, signal) => {
        leases.down = true
        await wait(150)
        leases.down = false
        await wait(150)
        assert.equal(signal.aborted, false)
        return 'done'
      },
      300
    )
    assert.equal(result, 'done')
    assert.ok(leases.refreshes >= 2)
  })

  test('a store unreachable past the lease aborts the body', async () => {
    const leases = new UnreachableLeaseService()
    let aborted = false
    await assert.rejects(
      holdLease(
        leases,
        'stage',
        async (_lease, signal) => {
          leases.down = true
          await new Promise<void>((resolve) => {
            signal.addEventListener('abort', () => resolve())
            setTimeout(resolve, 2_000)
          })
          aborted = signal.aborted
        },
        300
      ),
      (err: Error) => err.name === 'LeaseLostError'
    )
    assert.equal(aborted, true)
  })

  test('a store unreachable when the body finishes cannot vouch for it', async () => {
    const leases = new UnreachableLeaseService()
    await assert.rejects(
      holdLease(leases, 'stage', async () => {
        leases.down = true
      }),
      (err: Error) => err.name === 'LeaseLostError'
    )
  })
})

/** A store whose refresh throws on its next `failures` calls, then recovers. */
class FlakyLeaseService extends InMemoryLeaseService {
  failures = 0

  async refresh(lease: Lease, ttlMs: number) {
    if (this.failures > 0) {
      this.failures--
      throw new Error('database is locked')
    }
    return super.refresh(lease, ttlMs)
  }
}

describe('holdLease closing check', () => {
  test('a closing renewal that throws once is retried, not counted lost', async () => {
    const leases = new FlakyLeaseService()
    const result = await holdLease(leases, 'stage', async () => {
      leases.failures = 2
      return 'done'
    })
    assert.equal(result, 'done')
  })

  test('a lease another holder took is still lost', async () => {
    const leases = new FlakyLeaseService()
    await assert.rejects(
      holdLease(leases, 'stage', async (lease) => {
        await leases.release(lease)
        await leases.acquire('stage', 'someone-else', 60_000)
      }),
      (err: Error) => err.name === 'LeaseLostError'
    )
  })

  test('afterRelease runs once the lease is released, even when the body throws', async () => {
    const leases = new InMemoryLeaseService()
    let heldAtRelease: boolean | undefined
    await assert.rejects(
      holdLease(
        leases,
        'stage',
        async () => {
          throw new Error('boom')
        },
        {
          afterRelease: async (lease) => {
            heldAtRelease = (await leases.get(lease.key)) !== null
          },
        }
      ),
      /boom/
    )
    assert.equal(heldAtRelease, false)
  })

  test('a failing afterRelease does not fail the body', async () => {
    const result = await holdLease(
      new InMemoryLeaseService(),
      'stage',
      async () => 'done',
      {
        afterRelease: async () => {
          throw new Error('housekeeping failed')
        },
      }
    )
    assert.equal(result, 'done')
  })
})

/** A store whose refresh takes `delayMs` to answer. */
class SlowLeaseService extends InMemoryLeaseService {
  constructor(private readonly delayMs: number) {
    super()
  }

  async refresh(lease: Lease, ttlMs: number) {
    await wait(this.delayMs)
    return super.refresh(lease, ttlMs)
  }
}

describe('holdLease when the body finishes mid-renewal', () => {
  // The body ends while a renewal is in flight, so renewing is told to stop
  // before it reaches its next wait. That wait must not run out the interval.
  test('returns once the renewal lands, not an interval later', async () => {
    const ttlMs = 3_000
    const leases = new SlowLeaseService(100)
    const started = Date.now()

    await holdLease(leases, 'stage', () => wait(1_050), ttlMs)

    assert.ok(
      Date.now() - started < 1_800,
      `holdLease took ${Date.now() - started}ms; it waited out a renewal interval after the body finished`
    )
  })
})
