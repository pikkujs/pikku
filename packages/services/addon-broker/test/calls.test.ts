import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { KeyCalls } from '../dist/index.js'
import { NotSent } from '../dist/addresses.js'
import { fits } from '../dist/calls.js'
import { loadConnector } from '../dist/catalogue.js'
import { profiles } from '../dist/profiles.js'

type Sent = { url: string; init: RequestInit }
const airtable = '@pikku/addon-airtable'
const shopify = '@pikku/addon-shopify'
const key = async () => 'secret-key'
const table = { baseId: 'app1', tableId: 'People' }
const record = { ...table, recordId: 'rec1' }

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
      const result = await broker.call({
        packageName,
        address,
        action,
        key,
        input: input as Record<string, unknown>,
      })
      assert.equal(result.state, 'done', name)
      assert.equal(sent.length, 1, name)
      assert.equal(sent[0].init.method, request.split(' ')[0], name)
      assert.equal(sent[0].init.redirect, 'error', name)
      assert.ok(sent[0].init.signal, name + ' has no time limit')
      assert.doesNotMatch(
        sent[0].url + JSON.stringify([...new Headers(sent[0].init.headers)]),
        /placeholder|undefined/,
        name
      )
    }
    for (const write of Object.values(profile.writes))
      assert.doesNotMatch(write, /\?/)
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
      input: table,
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
    { ...record, recordId: 'rec1?records[]=rec2' },
    { ...record, recordId: 'rec1;x' },
    { ...record, recordId: 'rec1%00' },
    { ...record, tableId: 'a%252fb' },
    { ...record, tableId: 'a%3Fb' },
    { ...record, tableId: 'People?fields[]=Name' },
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

test('only the listed request fits an action', () => {
  const host = 'api.airtable.com'
  const [read, write] = [
    'GET /v0/{baseId:app*}/{tableId:name}?limit&sort',
    'POST /v0/{baseId:app*}/{tableId:name}',
  ]
  const input = { baseId: 'app1', tableId: 'Sales Länder' }
  const fit = (request: string, method: string, url: string, given = input) =>
    fits(request, host, method, new URL(url), given)
  const list = 'https://api.airtable.com/v0/app1/Sales%20L%C3%A4nder'
  assert.ok(fit(read, 'GET', list + '?limit=1&sort[0][field]=a'))
  assert.ok(fit(write, 'POST', list))
  for (const [request, method, url] of [
    [read, 'POST', list],
    [write, 'DELETE', list],
    [write, 'POST', list + '?limit=1'],
    [read, 'GET', list + '?view=x'],
    [read, 'GET', list + '#x'],
    [read, 'GET', list + '/x'],
    [read, 'GET', 'https://evil.test/v0/app1/Sales%20L%C3%A4nder'],
    [read, 'GET', 'http://api.airtable.com/v0/app1/Sales%20L%C3%A4nder'],
    [read, 'GET', 'https://api.airtable.com:8443/v0/app1/Sales%20L%C3%A4nder'],
    [read, 'GET', 'https://me@api.airtable.com/v0/app1/Sales%20L%C3%A4nder'],
  ])
    assert.ok(!fit(request, method, url), method + ' ' + url)
  const other = { baseId: 'meta', tableId: 'bases' }
  assert.ok(!fit(read, 'GET', 'https://api.airtable.com/v0/meta/bases', other))
})

test('only the content type and body come from the connector', async () => {
  const { calls: broker, sent } = calls(json({}))
  const input = { ...table, fields: { Name: 'Ada' } }
  await broker.call({
    packageName: airtable,
    action: 'createRecord',
    key,
    input,
  })
  assert.deepEqual(Object.fromEntries(new Headers(sent[0].init.headers)), {
    accept: 'application/json',
    authorization: 'Bearer secret-key',
    'content-type': 'application/json',
    'user-agent': 'pikku-broker',
  })
})

// What the services really answer, taken from their API documentation.
test('an ordinary answer counts as a success', async () => {
  const freshdesk = '@pikku/addon-freshdesk'
  const order = {
    id: 1,
    note: null,
    phone: null,
    fulfillment_status: null,
    line_items: [{ id: 2, sku: null }],
  }
  const at = { [freshdesk]: 'a.freshdesk.com', [shopify]: 'a.myshopify.com' }
  const gone = () => new Response(null, { status: 204 })
  for (const [packageName, action, input, answer] of [
    [freshdesk, 'ticketGetAll', {}, json([{ id: 1, group_id: null }])],
    [freshdesk, 'contactGetAll', {}, json([])],
    [freshdesk, 'ticketDelete', { id: '1' }, gone],
    ['@pikku/addon-hubspot', 'dealDelete', { dealId: '1' }, gone],
    [
      shopify,
      'createOrder',
      { lineItems: [{ variantId: 1, quantity: 1 }] },
      json({ order }, 201),
    ],
    [
      shopify,
      'listProducts',
      {},
      json({ products: [{ id: 1, body_html: null }] }),
    ],
  ] as const) {
    const { calls: broker } = calls(answer)
    const address = (at as Record<string, string>)[packageName]
    const call = { packageName, address, action, key, input }
    assert.equal((await broker.call(call)).state, 'done', action)
  }
  const { calls: broker } = calls(json([{ id: 1 }]))
  const account = { packageName: freshdesk, address: at[freshdesk], key }
  assert.equal(await broker.test(account), 'accepted')
  // An error dressed up as a success says nothing about the key.
  for (const { packageName, origin, check } of profiles)
    if (check)
      for (const answer of [{}, { error: 'invalid token' }])
        assert.equal(
          await calls(json(answer)).calls.test({
            packageName,
            address: origin.includes('*')
              ? new URL(origin).host.replace('*', 'a')
              : undefined,
            key,
          }),
          'untested',
          packageName
        )
})

test('refuses what a connector would leave out', async () => {
  const { calls: broker, sent } = calls(json({}))
  const notion = '@pikku/addon-notion'
  const text = [{ text: { content: 'New title' } }]
  for (const [packageName, action, input, field] of [
    [
      notion,
      'patchPage',
      { page_id: 'p1', properties: { Name: { title: text } } },
      'text',
    ],
    [
      '@pikku/addon-freshdesk',
      'ticketCreate',
      { subject: 'Broken', priority: 4 },
      'priority',
    ],
    [notion, 'getSelf', { extra: 1 }, 'extra'],
    [
      '@pikku/addon-freshdesk',
      'ticketCreate',
      { subject: 'x', '': 1, priority: 4 },
      '',
    ],
    [
      notion,
      'patchPage',
      { page_id: 'p1', properties: { Done: { checkbox: true, '': 1 } } },
      '',
    ],
    [notion, 'getSelf', { ['x\n'.repeat(99)]: 1 }, '(x\\\\n){25}'],
  ] as const)
    await assert.rejects(
      broker.call({
        packageName,
        address: packageName === notion ? undefined : 'a.freshdesk.com',
        action,
        key,
        input,
      }),
      new RegExp(`cannot send "${field}"`)
    )
  assert.equal(sent.length, 0)
  const properties = {
    Done: { checkbox: true },
    State: { status: { name: 'x' } },
  }
  await broker.call({
    packageName: notion,
    action: 'patchPage',
    key,
    input: { page_id: 'p1', properties },
  })
  assert.deepEqual(JSON.parse(String(sent[0].init.body)), { properties })
})

test('a call goes only where its input says', async () => {
  const { calls: broker, sent } = calls(json({}))
  const notion = '@pikku/addon-notion'
  for (const [packageName, action, input] of [
    [airtable, 'createRecord', { baseId: 'app1', tableId: '../app2/U' }],
    [airtable, 'deleteRecord', { ...table, recordId: '../U/rec2' }],
    [airtable, 'createRecord', { ...table, tableId: 'Orders#' }],
    [airtable, 'createRecord', { ...table, tableId: 'What?' }],
    // The other base is named, but not as the base.
    [
      airtable,
      'listRecords',
      {
        baseId: 'app1',
        tableId: '../app2/U',
        offset: 'app2',
        filterByFormula: 'U',
      },
    ],
    [
      notion,
      'retrieveAPageProperty',
      { page_id: 'p1', property_id: '../../p2/properties/x' },
    ],
  ] as const)
    await assert.rejects(
      broker.call({
        packageName,
        action,
        key,
        input: action === 'createRecord' ? { ...input, fields: {} } : input,
      }),
      /does not fit/,
      JSON.stringify(input)
    )
  assert.equal(sent.length, 0)
  for (const tableId of ['Sales Länder', 'Sales%20L%C3%A4nder', '注文 🥑'])
    await broker.call({
      packageName: airtable,
      action: 'listRecords',
      key,
      input: { baseId: 'app1', tableId },
    })
  assert.equal(sent.length, 3)
})

test('nothing is sent once the connector has given up', async () => {
  const { calls: broker, sent } = calls(json({}))
  const { handler } = (await loadConnector(airtable)).get('createRecord')!
  const original = handler.func
  let started!: () => void
  const asked = new Promise<void>((done) => (started = done))
  let release!: (key: string) => void
  const late = new Promise<string>((done) => (release = done))
  handler.func = async (...args) => {
    void original(...args).catch(() => {})
    await asked
    throw new Error('gave up')
  }
  try {
    const result = await broker.call({
      packageName: airtable,
      action: 'createRecord',
      key: () => {
        started()
        return late
      },
      input: { ...table, fields: {} },
    })
    assert.ok(result.state === 'failed' && !result.mayHaveHappened)
    release('secret-key')
    await new Promise((done) => setTimeout(done, 20))
    assert.equal(sent.length, 0)
  } finally {
    handler.func = original
  }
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
    ['@pikku/addon-notion', 'updatePageMarkdown'],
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
      input: action === 'listRecords' ? table : { ...table, fields: {} },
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
    input: table,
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
      input: table,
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
        input: table,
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
