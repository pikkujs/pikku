import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AddonBroker,
  bearerTransport,
  ApprovalRequired,
  connectors,
  type Binding,
  type BrokerHost,
} from '../dist/index.js'
import { brokerFetch, withTransport } from '../dist/transport.js'
import { loadConnector } from '../dist/catalogue.js'
import type { AuditEvent } from '@pikku/core/services'

const project = { organizationId: 'org', projectId: 'project' }
const stage = {
  ...project,
  purpose: 'application' as const,
  stageId: 'prod',
  stageType: 'production',
}
const research = {
  ...project,
  purpose: 'research' as const,
  runId: 'research-1',
}
const approval = {
  userId: 'owner',
  initiator: 'agent' as const,
  consumer: research,
  resource: 'sheet1',
  expiresAt: Date.now() + 60_000,
}
const pkg = '@pikku/addon-google-sheets'
const id = pkg + ':valuesGet'
const makeSource = (token = 'private-token') => ({
  ...project,
  id: 'connection',
  credential: 'googleSheets',
  scopes: ['read', 'edit'],
  read: async () => token,
})
function fixture() {
  const events: AuditEvent[] = []
  const sent: { token: string; resource: string; payload: unknown }[] = []
  const host: BrokerHost = {
    authorize: async () => 'allow',
    audit: {
      audit: async (event) => {
        events.push(event)
      },
    },
  }
  const binding: Binding<string> = {
    packageName: pkg,
    operation: 'valuesGet',
    credential: 'googleSheets',
    scopes: ['read'],
    effect: 'read',
    method: 'GET',
    variables: { GOOGLE_SHEETS_BASE_URL: 'https://sheets.googleapis.com' },
    url: (id) =>
      'https://sheets.googleapis.com/v4/spreadsheets/' + id + '/values/A1:B2',
    input: (spreadsheetId) => ({ spreadsheetId, range: 'A1:B2' }),
    async send(token, url, init) {
      assert.equal(init.redirect, 'error')
      assert.equal(new Headers(init.headers).has('authorization'), false)
      const resource = new URL(url).pathname.split('/')[3]
      const payload = { url, method: init.method }
      sent.push({ token, resource, payload })
      return Response.json({ values: [[resource]], extra: 'unapproved' })
    },
    project: (result) => (result as { values: string[][] }).values,
  }
  return { host, broker: new AddonBroker(host), events, binding, sent }
}

test('the allowlist excludes SDK packages and arbitrary imports', async () => {
  assert.ok(connectors.length > 100)
  assert.ok(connectors.some((c) => c.name === pkg))
  for (const name of [
    '@pikku/addon-stripe',
    '@pikku/addon-openai',
    'node:fs',
    pkg + '/extra',
    '__proto__',
  ]) {
    assert.throws(() => loadConnector(name), /not installed/)
  }
  const first = loadConnector(pkg)
  assert.equal(first, loadConnector(pkg))
  assert.ok((await first).has('valuesGet'))
})

test('real Sheets function uses only the approved transport and projects the result', async () => {
  const { broker, events, binding, sent } = fixture()
  const grant = broker.grant(makeSource(), binding, approval)
  const tools = grant.forConsumer(research)
  assert.deepEqual(await tools.execute(id), [['sheet1']])
  assert.deepEqual(sent, [
    {
      token: 'private-token',
      resource: 'sheet1',
      payload: { url: binding.url('sheet1'), method: 'GET' },
    },
  ])
  assert.deepEqual(
    events.map((e) => e.type),
    ['connector.started', 'connector.completed']
  )
  assert.equal(events[0].traceId, events[1].traceId)
  assert.doesNotMatch(JSON.stringify(events), /private-token|sheet1|A1:B2/)
  grant.revoke()
  await assert.rejects(tools.execute(id))
  assert.equal(sent.length, 1)
})

test('denied, unapproved and out-of-scope calls cannot read credentials or dispatch', async () => {
  const { broker, binding, host, sent } = fixture()
  let reads = 0
  const source = { ...makeSource(), read: async () => String(++reads) }
  const grant = broker.grant(source, binding, approval)
  for (const other of [
    stage,
    { ...research, runId: 'other' },
    { ...research, projectId: 'other' },
  ]) {
    assert.throws(() => grant.forConsumer(other))
  }
  assert.throws(() =>
    broker.grant({ ...source, scopes: [] }, binding, approval)
  )
  const tools = grant.forConsumer(research)
  await assert.rejects(tools.execute(pkg + ':valuesClear'))
  host.authorize = async () => 'ask'
  await assert.rejects(tools.execute(id), ApprovalRequired)
  host.authorize = async () => 'deny'
  await assert.rejects(tools.execute(id), /denied/)
  host.authorize = async () => 'allow'
  const mismatch = broker.grant(
    source,
    { ...binding, url: () => 'https://wrong.example.org/wrong' },
    approval
  )
  await assert.rejects(mismatch.forConsumer(research).execute(id))
  assert.equal(sent.length, 0)
  assert.equal(reads, 0)
})

test('research requires explicit expiry and cannot be granted writes, extra scopes or a different project', () => {
  const { broker, binding } = fixture()
  for (const change of [
    { expiresAt: undefined },
    { expiresAt: Date.now() - 1 },
    { expiresAt: Infinity },
    { consumer: { ...research, projectId: 'other' } },
    { resource: '' },
  ])
    assert.throws(() =>
      broker.grant(makeSource(), binding, { ...approval, ...change })
    )
  for (const change of [
    { effect: 'write' as const, method: 'POST' as const },
    { scopes: ['admin'] },
    { credential: 'different' },
  ])
    assert.throws(() =>
      broker.grant(makeSource(), { ...binding, ...change }, approval)
    )
})

test('an agent write requires its own stage decision on every call', async () => {
  const { broker, host, sent, binding } = fixture()
  const write: Binding<string> = {
    ...binding,
    operation: 'valuesClear',
    method: 'POST',
    scopes: ['edit'],
    effect: 'write',
    url: (id) => binding.url(id) + ':clear',
    project: () => true,
  }
  assert.throws(() => broker.grant(makeSource(), write, approval))
  const tools = broker
    .grant(makeSource(), write, { ...approval, consumer: stage })
    .forConsumer(stage)
  let decisions = 0
  host.authorize = async (intent) => {
    assert.equal(intent.initiator, 'agent')
    assert.deepEqual(intent.input, { spreadsheetId: 'sheet1', range: 'A1:B2' })
    return ++decisions === 2 ? 'allow' : 'ask'
  }
  const action = pkg + ':valuesClear'
  await assert.rejects(tools.execute(action), ApprovalRequired)
  assert.equal(await tools.execute(action), true)
  await assert.rejects(tools.execute(action), ApprovalRequired)
  assert.equal(sent.length, 1)
})

test('concurrent grants for one loaded addon keep their credentials and resources separate', async () => {
  const { broker, binding, sent } = fixture()
  await Promise.all(
    ['A', 'B'].map(async (resource) => {
      const source = {
        ...makeSource('token-' + resource),
        id: 'account-' + resource,
      }
      const tools = broker
        .grant(source, binding, { ...approval, resource })
        .forConsumer(research)
      assert.deepEqual(await tools.execute(id), [[resource]])
    })
  )
  assert.deepEqual(sent.map((s) => s.resource + ':' + s.token).sort(), [
    'A:token-A',
    'B:token-B',
  ])
})

test('revoking during credential resolution prevents dispatch', async () => {
  const { broker, binding, sent } = fixture()
  const grant = broker.grant(
    {
      ...makeSource(),
      read: async () => {
        grant.revoke()
        return 'private'
      },
    },
    binding,
    approval
  )
  await assert.rejects(grant.forConsumer(research).execute(id))
  assert.equal(sent.length, 0)
})

test('HubSpot provider errors stay out of the result and audit log', async () => {
  const { broker, binding, events } = fixture()
  const hubspot = '@pikku/addon-hubspot'
  let observed: unknown
  const grant = broker.grant(
    { ...makeSource(), credential: 'HUBSPOT_API_KEY' },
    {
      ...binding,
      packageName: hubspot,
      credential: 'HUBSPOT_API_KEY',
      operation: 'contactGet',
      url: (resource) =>
        'https://api.hubapi.com/crm/v3/objects/contacts/' +
        resource +
        '?properties=email',
      input: (contactId) => ({ contactId, properties: ['email'] }),
      send: async (_, resource, data) => {
        observed = { url: resource, method: data.method }
        throw new Error('private-provider-error')
      },
    },
    { ...approval, resource: '23' }
  )
  await assert.rejects(
    grant.forConsumer(research).execute(hubspot + ':contactGet'),
    /^Error: Connector operation failed$/
  )
  assert.deepEqual(observed, {
    url: 'https://api.hubapi.com/crm/v3/objects/contacts/23?properties=email',
    method: 'GET',
  })
  assert.equal(events.at(-1)?.outcome, 'failed')
  assert.doesNotMatch(JSON.stringify(events), /private-provider-error/)
})

test('installed packages match their pins and only use core and Zod at runtime', () => {
  for (const { name, version } of connectors) {
    const path = new URL('../../package.json', import.meta.resolve(name))
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    assert.equal(manifest.name, name)
    assert.equal(manifest.version, version, name)
    for (const key of [
      'dependencies',
      'optionalDependencies',
      'peerDependencies',
    ]) {
      for (const dep of Object.keys(manifest[key] ?? {})) {
        assert.ok(
          ['@pikku/core', 'zod'].includes(dep),
          name + ' depends on ' + dep
        )
      }
    }
  }
})

test('simultaneous Gmail calls use separate accounts on the first import', async () => {
  const { broker, binding } = fixture()
  const packageName = '@pikku/addon-gmail'
  const operation = 'messageGet'
  const results = await Promise.all(
    ['one', 'two'].map((resource) => {
      const source = {
        ...makeSource('token-' + resource),
        id: resource,
        credential: 'gmailOAuth',
      }
      return broker
        .grant(
          source,
          {
            ...binding,
            packageName,
            operation,
            credential: 'gmailOAuth',
            url: (id) =>
              'https://gmail.googleapis.com/gmail/v1/users/me/messages/' +
              id +
              '?format=metadata&metadataHeaders=Subject',
            input: (id) => ({
              id,
              format: 'metadata',
              metadataHeaders: ['Subject'],
            }),
            async send(token, url, init) {
              assert.equal(token, 'token-' + resource)
              assert.equal(new URL(url).pathname.split('/').pop(), resource)
              assert.equal(init.method, 'GET')
              return Response.json({ id: resource, threadId: 'private' })
            },
            project: (result) => (result as { id: string }).id,
          },
          { ...approval, resource }
        )
        .forConsumer(research)
        .execute(packageName + ':' + operation)
    })
  )
  assert.deepEqual(results, ['one', 'two'])
})

test('unavailable operations and invalid inputs fail before credential lookup', async () => {
  const { broker, binding, sent, events } = fixture()
  let reads = 0
  const source = { ...makeSource(), read: async () => String(++reads) }
  for (const candidate of [
    { ...binding, operation: 'notAnAction' },
    { ...binding, input: () => ({ spreadsheetId: 42 }) },
    { ...binding, packageName: '@pikku/addon-wikipedia', operation: 'search' },
  ]) {
    const tools = broker
      .grant(source, candidate, approval)
      .forConsumer(research)
    await assert.rejects(
      tools.execute(tools.operations[0]),
      /Connector operation failed/
    )
  }
  assert.equal(reads, 0)
  assert.equal(sent.length, 0)
  assert.equal(events.filter((e) => e.outcome === 'failed').length, 3)
})

test('Airtable service builds listRecords filters and ordering before the broker authenticates', async () => {
  const { broker, binding } = fixture()
  const credential = 'AIRTABLE_API_KEY'
  const packageName = '@pikku/addon-airtable'
  const target =
    'https://api.airtable.com/v0/base/jobs?pageSize=2&filterByFormula=Active&sort%5B0%5D%5Bfield%5D=Job+date&sort%5B0%5D%5Bdirection%5D=desc'
  let observed
  const tools = broker
    .grant(
      { ...makeSource(), credential },
      {
        ...binding,
        packageName,
        credential,
        operation: 'listRecords',
        url: () => target,
        input: (tableId) => ({
          baseId: 'base',
          tableId,
          pageSize: 2,
          filterByFormula: 'Active',
          sort: [{ field: 'Job date', direction: 'desc' }],
        }),
        async send(token, url, init) {
          observed = {
            token,
            url,
            method: init.method,
            headers: Object.fromEntries(new Headers(init.headers)),
          }
          return Response.json({
            records: [{ id: 'row', fields: { private: true } }],
          })
        },
        project: (value) =>
          (value as { records: { id: string }[] }).records.map(
            (record) => record.id
          ),
      },
      { ...approval, resource: 'jobs' }
    )
    .forConsumer(research)
  assert.deepEqual(await tools.execute(packageName + ':listRecords'), ['row'])
  assert.deepEqual(observed, {
    token: 'private-token',
    url: target,
    method: 'GET',
    headers: { 'content-type': 'application/json' },
  })
})

test('Airtable write reaches a fake provider only after approval with the host token', async () => {
  const { broker, host, events } = fixture()
  const credential = 'AIRTABLE_API_KEY'
  const packageName = '@pikku/addon-airtable'
  const target = 'https://api.airtable.com/v0/base/jobs'
  const requests: unknown[] = []
  const tools = broker
    .grant(
      { ...makeSource(), credential },
      {
        packageName,
        credential,
        operation: 'createRecord',
        effect: 'write',
        method: 'POST',
        scopes: ['edit'],
        url: () => target,
        input: (tableId) => ({
          baseId: 'base',
          tableId,
          fields: { job: 'Prune' },
        }),
        send: bearerTransport(async (url, init) => {
          requests.push({
            url,
            method: init.method,
            headers: Object.fromEntries(new Headers(init.headers)),
            redirect: init.redirect,
            body: init.body,
          })
          return Response.json({ id: 'job-5', fields: { job: 'Prune' } })
        }),
        project: (value) => (value as { id: string }).id,
      },
      { ...approval, resource: 'jobs', consumer: stage }
    )
    .forConsumer(stage)
  const operation = packageName + ':createRecord'
  host.authorize = async () => 'ask'
  await assert.rejects(tools.execute(operation), ApprovalRequired)
  assert.equal(requests.length, 0)
  host.authorize = async () => 'allow'
  assert.equal(await tools.execute(operation), 'job-5')
  assert.deepEqual(requests, [
    {
      url: target,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer private-token',
      },
      redirect: 'error',
      body: '{"fields":{"job":"Prune"}}',
    },
  ])
  assert.doesNotMatch(JSON.stringify(events), /Prune|private-token|placeholder/)
})

test('injected fetch is scoped to one request and never replaces host fetch', async () => {
  const original = globalThis.fetch
  const url = 'https://test.example.org/'
  let calls = 0
  assert.throws(() => brokerFetch(url), /No active/)
  await withTransport(
    async () => {
      calls++
      return Response.json({})
    },
    async () => {
      assert.equal(globalThis.fetch, original)
      await brokerFetch(url)
      await assert.rejects(brokerFetch(url), /Unexpected/)
    }
  )
  assert.equal(calls, 1)
  assert.throws(() => brokerFetch(url), /No active/)
  assert.equal(globalThis.fetch, original)
})

test('a handler cannot claim success by swallowing a rejected request', async () => {
  await assert.rejects(
    withTransport(
      async () => {
        throw new Error('denied')
      },
      async () => {
        await brokerFetch('https://test.example.org/').catch(() => undefined)
        return 'success'
      }
    ),
    /did not complete/
  )
})
