import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { KeyCalls } from '../dist/index.js'
import { NotSent } from '../dist/addresses.js'
import { loadConnector } from '../dist/catalogue.js'
import { profiles } from '../dist/profiles.js'

type Sent = { url: string; init: RequestInit }
const airtable = '@pikku/addon-airtable'
const shopify = '@pikku/addon-shopify'
const key = async () => 'secret-key'
const record = { baseId: 'app1', tableId: 'People', recordId: 'rec1' }

function calls(answer: (sent: Sent) => Response | Promise<Response>) {
  const sent: Sent[] = []
  return {
    sent,
    calls: new KeyCalls(async (url, init) => {
      sent.push({ url, init })
      return answer({ url, init })
    }),
  }
}
const json =
  (data: unknown, status = 200) =>
  () =>
    Response.json(data, { status })
const header = (sent: Sent, name: string) =>
  new Headers(sent.init.headers).get(name)

// Fill what an action requires, with ids shaped like the service's own.
function sample(schema: any, name = ''): unknown {
  if (schema.const !== undefined) return schema.const
  if (schema.enum) return schema.enum[0]
  const first = (schema.anyOf ?? schema.oneOf)?.[0]
  if (first) return sample(first, name)
  switch (schema.type) {
    case 'object':
      return Object.fromEntries(
        (schema.required ?? []).map((k: string) => [
          k,
          sample(schema.properties?.[k] ?? {}, k),
        ])
      )
    case 'array':
      return schema.minItems ? [sample(schema.items)] : []
    case 'integer':
    case 'number':
      return schema.minimum ?? 1
    case 'boolean':
      return true
    case 'null':
      return null
  }
  if (schema.format === 'email') return 'a@example.com'
  return { baseId: 'app1', recordId: 'rec1' }[name] ?? 'probe'
}

test('every listed action of every service sends its one request', async () => {
  for (const profile of profiles) {
    const { packageName, origin } = profile
    const connector = await loadConnector(packageName)
    const address = origin.includes('*')
      ? new URL(origin).host.replace('*', 'acme')
      : undefined
    for (const [action, request] of Object.entries({
      ...profile.reads,
      ...profile.writes,
    })) {
      const name = packageName + ' ' + action
      const entry = connector.get(action)
      assert.ok(entry, name + ' does not exist')
      const { calls: broker, sent } = calls(json({}))
      const input = entry.handler.input
        ? sample(
            z.toJSONSchema(entry.handler.input as never, {
              io: 'input',
              unrepresentable: 'any',
            })
          )
        : {}
      await broker.call({
        packageName,
        address,
        action,
        key,
        input: input as Record<string, unknown>,
      })
      assert.equal(sent.length, 1, name)
      assert.equal(sent[0].init.method, request.split(' ')[0], name)
      assert.doesNotMatch(
        sent[0].url + JSON.stringify([...new Headers(sent[0].init.headers)]),
        /placeholder|undefined/,
        name
      )
    }
    for (const read of Object.keys(profile.reads))
      assert.ok(!Object.hasOwn(profile.writes, read), read + ' is listed twice')
  }
})

test('puts the key where each service expects it', async () => {
  const where: Record<string, [string, string]> = {
    '@pikku/addon-airtable': ['authorization', 'Bearer secret-key'],
    '@pikku/addon-freshdesk': [
      'authorization',
      'Basic ' + Buffer.from('secret-key:X').toString('base64'),
    ],
    '@pikku/addon-hubspot': ['authorization', 'Bearer secret-key'],
    '@pikku/addon-notion': ['authorization', 'Bearer secret-key'],
    '@pikku/addon-shopify': ['x-shopify-access-token', 'secret-key'],
  }
  assert.deepEqual(
    profiles.map((p) => p.packageName),
    Object.keys(where)
  )
  for (const { packageName, authenticate } of profiles)
    assert.deepEqual([...authenticate('secret-key')], where[packageName])
  const { calls: broker, sent } = calls(json({}))
  await broker.test({
    packageName: shopify,
    address: 'https://acme.myshopify.com/admin',
    key,
  })
  assert.equal(new URL(sent[0].url).host, 'acme.myshopify.com')
  assert.equal(header(sent[0], 'x-shopify-access-token'), 'secret-key')
  assert.equal(header(sent[0], 'authorization'), null)
  await broker.test({ packageName: '@pikku/addon-notion', key })
  assert.equal(header(sent[1], 'notion-version'), '2026-03-11')
})

test('returns what the service answered', async () => {
  const { calls: broker } = calls(json({ records: [], offset: 'next' }))
  assert.deepEqual(
    await broker.call({
      packageName: airtable,
      action: 'listRecords',
      key,
      input: record,
    }),
    { state: 'done', output: { records: [], offset: 'next' } }
  )
})

test('an id cannot turn one action into another', async () => {
  const { calls: broker, sent } = calls(json({}))
  let keyRead = false
  const watched = async () => {
    keyRead = true
    return 'secret-key'
  }
  for (const input of [
    { ...record, recordId: '../../meta' },
    { ...record, baseId: 'meta', tableId: 'bases' },
    { ...record, recordId: '' },
    { ...record, tableId: 'a%2Fb' },
    { ...record, recordId: 'rec1#x' },
  ])
    await assert.rejects(
      broker.call({
        packageName: airtable,
        action: 'getRecord',
        key: watched,
        input,
      }),
      /does not fit/,
      JSON.stringify(input)
    )
  await assert.rejects(
    broker.call({
      packageName: shopify,
      address: 'acme.myshopify.com',
      action: 'deleteCustomer',
      key: watched,
      input: { customerId: '../orders/1' },
    }),
    /does not fit/
  )
  assert.equal(sent.length, 0)
  assert.equal(keyRead, false)
})

test('a customer address has to fit the service', () => {
  const broker = new KeyCalls()
  assert.equal(
    broker.address(shopify, ' https://Acme.myshopify.com/admin '),
    'acme.myshopify.com'
  )
  for (const address of [
    undefined,
    'acme',
    'myshopify.com',
    'a.b.myshopify.com',
    'acme.myshopify.com.evil.com',
    'evil.com/acme.myshopify.com',
    'http://acme.myshopify.com',
    'https://acme.myshopify.com:8443',
    'https://me@acme.myshopify.com',
  ])
    assert.throws(() => broker.address(shopify, address), /address like/)
  assert.equal(broker.address(airtable), 'api.airtable.com')
  assert.throws(() => broker.address(airtable, 'evil.com'), /one address/)
})

test('actions that were not reviewed cannot be called', async () => {
  const { calls: broker, sent } = calls(json({}))
  for (const [packageName, action] of [
    ['@pikku/addon-notion', 'createAToken'],
    ['@pikku/addon-notion', 'toString'],
    ['@pikku/addon-zendesk', 'listTickets'],
  ])
    await assert.rejects(
      broker.call({ packageName, action, key }),
      /not available/
    )
  assert.equal(sent.length, 0)
})

test('says whether a failed write may have happened', async () => {
  const outcome = async (
    action: string,
    answer: () => Response | Promise<Response>
  ) => {
    const result = await calls(answer).calls.call({
      packageName: airtable,
      action,
      key,
      input: { ...record, fields: {} },
    })
    assert.equal(result.state, 'failed')
    return result.state === 'failed' && result.mayHaveHappened
  }
  const lost = () => Promise.reject(new Error('cut off'))
  const unsent = () => Promise.reject(new NotSent('private'))
  assert.equal(await outcome('createRecord', json({}, 422)), false)
  assert.equal(await outcome('createRecord', json({}, 408)), true)
  assert.equal(await outcome('createRecord', json({}, 500)), true)
  assert.equal(await outcome('createRecord', () => new Response('?')), true)
  assert.equal(await outcome('createRecord', lost), true)
  assert.equal(await outcome('createRecord', unsent), false)
  assert.equal(await outcome('listRecords', lost), false)
})

test('a failure never repeats the answer or the key', async () => {
  const { calls: broker } = calls(json({ error: 'bad secret-key' }, 400))
  const result = await broker.call({
    packageName: airtable,
    action: 'listRecords',
    key,
    input: record,
  })
  assert.deepEqual(result, {
    state: 'failed',
    message: 'The service answered 400.',
    status: 400,
    mayHaveHappened: false,
  })
  await assert.rejects(
    broker.call({
      packageName: airtable,
      action: 'listRecords',
      key: async () => 'secret key\n',
      input: record,
    }),
    (error: Error) => !error.message.includes('secret key')
  )
})

test("passes on the host's own error when the key cannot be read", async () => {
  const { calls: broker, sent } = calls(json({}))
  const gone = new Error('Please reconnect the account.')
  const thrown = () => {
    throw gone
  }
  for (const key of [() => Promise.reject(gone), thrown])
    await assert.rejects(
      broker.call({
        packageName: airtable,
        action: 'listRecords',
        key,
        input: record,
      }),
      gone
    )
  assert.equal(sent.length, 0)
})

test('describes what an action does and takes', async () => {
  const broker = new KeyCalls()
  const actions = await broker.describe(airtable)
  const read = actions.find((a) => a.name === 'getRecord')!
  assert.equal(read.effect, 'read')
  assert.match(read.description!, /single record/)
  assert.deepEqual(read.input!.required, ['baseId', 'tableId', 'recordId'])
  const notion = await broker.describe('@pikku/addon-notion')
  assert.doesNotMatch(JSON.stringify(notion), /Notion-Version/)
})

test('tests a key with one read', async () => {
  const hubspot = '@pikku/addon-hubspot'
  for (const [status, expected] of [
    [200, 'accepted'],
    [401, 'rejected'],
    [403, 'untested'],
    [500, 'untested'],
  ] as const) {
    const { calls: broker, sent } = calls(json({ results: [] }, status))
    assert.equal(await broker.test({ packageName: hubspot, key }), expected)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].init.method, 'GET')
  }
  const { calls: broker, sent } = calls(json({}))
  assert.equal(await broker.test({ packageName: airtable, key }), 'untested')
  assert.equal(sent.length, 0)
  for (const service of broker.services())
    if (service.testable) {
      const { check, reads } = profiles.find(
        (p) => p.packageName === service.packageName
      )!
      assert.ok(Object.hasOwn(reads, check!.action))
    }
})
