import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { addSchema } from '../../../src/schema/index.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import {
  wireFilteredTrigger,
  wireTrigger,
} from '../../../src/wirings/trigger/trigger-runner.js'
import { dispatchWebhookSourceJob } from '../../../src/wirings/trigger/webhook-source-runner.js'

const schema = JSON.parse(
  readFileSync(new URL('./spike-issue.schema.json', import.meta.url), 'utf8')
)
const quiet = { debug() {}, info() {}, warn() {}, error() {} }
const issue = {
  title: 'Login fails, password: hunter2hunter2',
  body: 'Anna is leaving in March',
  author: { name: 'Anna', email: 'anna@example.com' },
  labels: [{ name: 'bug', by: 'anna' }],
  hookToken: 'abc',
  milestone: 'v2',
  addedLater: 'new field',
}
let seen: { data?: unknown; user?: string }[]
beforeEach(() => {
  resetPikkuState()
  seen = []
  pikkuState(null, 'package', 'singletonServices', { logger: quiet } as never)
  addSchema('IssuesClosedEvent', schema)
  pikkuState(null, 'trigger', 'webhookSourceMeta').issues = {
    name: 'issues',
    method: 'post',
    route: '/webhooks/issues',
    events: ['closed'],
    eventSchemas: { closed: 'IssuesClosedEvent' },
  }
  ;(pikkuState(null, 'trigger', 'meta') as any)['issues:closed'] = {
    name: 'issues:closed',
    pikkuFuncId: 'remember',
  }
  pikkuState(null, 'function', 'meta').remember = {
    pikkuFuncId: 'remember',
    sessionless: true,
  } as never
})
const func = {
  func: async (_s: any, data: unknown, wire: any) => {
    seen.push({ data, user: wire.pikkuUserId })
  },
}
const send = (pikkuUserId?: string) =>
  dispatchWebhookSourceJob({
    source: 'issues',
    event: { name: 'closed', data: issue, pikkuUserId },
  })

const open = {
  title: 'Login fails, password: [removed]',
  labels: [{ name: 'bug' }],
}

test('each level lets less through, and what nobody marked never passes', async () => {
  for (const [filter, expected] of [
    ['private', open],
    ['pii', { ...open, body: issue.body }],
    [
      'secret',
      { ...open, body: issue.body, author: issue.author, labels: issue.labels },
    ],
  ] as const) {
    wireFilteredTrigger({ name: 'issues:closed', func, filter })
    await send()
    assert.deepEqual(seen.pop()!.data, expected, filter)
  }
})
test('each person picks their own level', async () => {
  const chosen: Record<string, 'private' | 'pii'> = { a: 'private', b: 'pii' }
  wireFilteredTrigger({
    name: 'issues:closed',
    func,
    filter: (_s, { pikkuUserId }) => chosen[pikkuUserId!]!,
  })
  await send('a')
  await send('b')
  assert.deepEqual(seen, [
    { data: open, user: 'a' },
    { data: { ...open, body: issue.body }, user: 'b' },
  ])
  await assert.rejects(send('nobody'), /Unknown event filter/)
  assert.equal(seen.length, 2)
})
test('a plain trigger still gets everything', async () => {
  wireTrigger({ name: 'issues:closed', func })
  await send()
  assert.deepEqual(seen[0]!.data, issue)
})
