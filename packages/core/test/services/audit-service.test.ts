import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createInvocationAudit,
  type AuditEvent,
  type AuditEventBatch,
  type AuditService,
  type AuditVerifyResult,
  NoopAuditService,
} from '../../src/services/audit-service.js'

describe('audit-service', () => {
  test('best-effort flush failures are logged and do not throw', async () => {
    const warnings: unknown[][] = []
    const audit = createInvocationAudit(
      {
        async audit(_event: AuditEvent): Promise<void> {
          throw new Error('should not use single-event write')
        },
        async write(_batch: AuditEventBatch): Promise<void> {
          throw new Error('sink failed')
        },
      },
      {
        wireType: 'rpc',
        wireId: 'wire-best-effort',
        functionId: 'bestEffortFunc',
        audit: { durability: 'best-effort' },
        logger: {
          warn: (...args: unknown[]) => warnings.push(args),
        },
      } as any
    )

    await audit.write({
      type: 'db.query',
      source: 'auto',
      queryId: 'q-1',
    })

    await assert.doesNotReject(async () => {
      await audit.close()
    })
    assert.equal(warnings.length, 1)
    assert.equal(warnings[0]?.[0], 'best-effort audit flush failed')
  })
})

describe('audit event ids', () => {
  test('are unique across invocations that reuse a queryId', async () => {
    const seen: Array<string | undefined> = []
    const service: AuditService = {
      async audit(event) {
        seen.push(event.eventId)
      },
    }
    for (const eventId of [undefined, undefined, 'given']) {
      const audit = createInvocationAudit(service, {
        audit: { durability: 'best-effort' },
      } as any)
      await audit.write({
        type: 'db.query',
        source: 'auto',
        queryId: 'q-1',
        eventId,
      })
      await audit.close()
    }

    assert.equal(new Set(seen).size, 3)
    assert.ok(seen[0] && seen[1])
    assert.equal(seen[2], 'given')
  })
})

describe('AuditService.verify', () => {
  test('is optional: NoopAuditService and a bare sink leave it absent', () => {
    const bare: AuditService = { async audit() {} }
    assert.equal('verify' in bare, false)
    assert.equal('verify' in new NoopAuditService(), false)
  })

  test('a sink may report a broken trail with the first bad id', async () => {
    const sink: AuditService = {
      async audit() {},
      async verify(): Promise<AuditVerifyResult> {
        return { intact: false, checked: 5, firstBadId: 'evt_3' }
      },
    }
    assert.deepEqual(await sink.verify!(), {
      intact: false,
      checked: 5,
      firstBadId: 'evt_3',
    })
  })
})
