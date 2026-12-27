import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuCheck, type CheckServices } from '@pikku/core/check'
import { projectMeta, runCheck } from '../../src/checks/index.js'

const services = (
  records: Parameters<typeof projectMeta>[0] = {}
): CheckServices => ({
  meta: projectMeta(records),
  files: {
    root: '/app',
    exists: () => false,
    read: async () => undefined,
    find: async () => [],
  },
  config: {},
  logger: { info() {}, warn() {}, debug() {} },
})

const fn = (invokes: string[] = []) => ({ invokes })
const route = (pikkuFuncId: string) => ({ pikkuFuncId })

/** The example the docs give: a warning only where it matters. */
const webhookWired = pikkuCheck({
  title: 'Subscriptions hear about cancellations',
  func: ({ meta }, _data, { report }) => {
    const [seller] = meta.usersOf('stripe:createSubscription')
    if (!seller) return
    if (meta.usersOf('stripe:webhook').some((user) => user.kind === 'http'))
      return
    report.warn('webhook-missing', {
      message: `${seller.name} sells subscriptions, but nothing hears when one is cancelled`,
      fix: 'Wire stripe:webhook to a POST route',
    })
  },
})

describe('a check over the meta', () => {
  test('says nothing when the project does not use what it is about', async () => {
    assert.deepEqual(await runCheck(webhookWired, services()), [])
  })

  test('names the function that needs the missing part', async () => {
    const found = await runCheck(
      webhookWired,
      services({ functions: { checkout: fn(['stripe:createSubscription']) } })
    )
    assert.equal(found.length, 1)
    assert.equal(found[0]!.id, 'webhook-missing')
    assert.equal(found[0]!.severity, 'warn')
    assert.match(found[0]!.message, /^checkout sells/)
  })

  test('says nothing once the part is there', async () => {
    const found = await runCheck(
      webhookWired,
      services({
        functions: { checkout: fn(['stripe:createSubscription']) },
        http: { post: { '/hooks': route('stripe:webhook') } },
      })
    )
    assert.deepEqual(found, [])
  })
})

describe('usersOf', () => {
  test('finds a workflow step in the generated graph', () => {
    const meta = projectMeta({
      workflows: {
        renew: {
          pikkuFuncId: 'renew',
          nodes: { Charge: { nodeId: 'Charge', rpcName: 'charge' } },
        },
      },
    })
    const [user] = meta.usersOf('charge')
    assert.equal(user?.kind, 'workflowStep')
    assert.equal(user?.name, 'renew')
  })
})

describe('the shared meta', () => {
  test('cannot be changed by a check, which is reported as failed', async () => {
    const found = await runCheck(
      pikkuCheck({
        title: 'Changes things',
        func: ({ meta }) => {
          Object.assign(meta.functions, { added: {} })
        },
      }),
      services()
    )
    assert.deepEqual(
      found.map((f) => [f.id, f.severity]),
      [['check-failed', 'error']]
    )
  })

  test('leaves the records it was given alone', () => {
    const functions = { a: fn() }
    projectMeta({ functions })
    assert.equal(Object.isFrozen(functions), false)
  })
})

describe('a check that does not finish', () => {
  test('keeps what it had found and adds an error', async () => {
    const found = await runCheck(
      pikkuCheck({
        title: 'Breaks',
        func: async (_services, _data, { report }) => {
          report.info('seen', { message: 'seen', fix: '' })
          throw new Error('no such thing')
        },
      }),
      services()
    )
    assert.deepEqual(
      found.map((f) => f.id),
      ['seen', 'check-failed']
    )
    assert.match(found[1]!.message, /"Breaks" did not finish: no such thing/)
  })

  test('rejects synchronous work that outlasts the timer', async () => {
    const found = await runCheck(
      pikkuCheck({
        title: 'Slow',
        func() {
          const deadline = performance.now() + 10
          while (performance.now() < deadline) {
            /* block the event loop */
          }
        },
      }),
      services(),
      {},
      { timeoutMs: 1 }
    )
    assert.match(found[0]!.message, /took more than/)
  })

  test('is an error when it takes too long', async () => {
    const found = await runCheck(
      pikkuCheck({ title: 'Hangs', func: () => new Promise(() => {}) }),
      services(),
      {},
      { timeoutMs: 10 }
    )
    assert.match(found[0]!.message, /took more than/)
  })
})
