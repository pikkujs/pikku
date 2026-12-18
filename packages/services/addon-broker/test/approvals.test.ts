import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  localConnections,
  type Application,
  type ConnectorFetch,
} from '@pikku/connectors'
import type { AuditEvent } from '@pikku/core/services'
import {
  bearerTransport,
  researchAction,
  stageAction,
  type Binding,
  type ResearchAction,
} from '../dist/index.js'

const project = { organizationId: 'org', projectId: 'site' }
const development = { stageId: 'dev', stageType: 'development' }
const registrationId = 'jobs'
const credential = 'AIRTABLE_API_KEY'
const packageName = '@pikku/addon-airtable'
const table = 'https://api.airtable.com/v0/base/jobs'
const file = 'https://airtable.com/base/jobs/'
const issuer = 'https://accounts.example.invalid'
const origin = 'https://local.example.invalid'
const owner = 'owner'
const scopes = ['read', 'write']
const registrations = [
  {
    registrationId,
    clientId: 'studio',
    clientSecret: 'client-secret',
    issuer,
    auth: 'body',
    scopes,
    credential: {
      name: credential,
      oauth2: {
        appCredentialSecretId: 'client',
        tokenSecretId: 'granted',
        authorizationUrl: issuer + '/authorize',
        tokenUrl: issuer + '/token',
        scopes,
      },
    },
    account: { url: issuer + '/profile', id: ['id'], label: ['label'] },
    research: {
      label: 'Jobs',
      description: 'Read the selected job',
      packageName,
      operation: 'getRecord',
      links: [file],
      url: table + '/{id}',
      input: { baseId: 'base', tableId: 'jobs', recordId: '{id}' },
      fields: [['fields', 'title']],
    },
  },
]

function fixture() {
  const records = new Map<string, unknown>()
  const credentials = {
    async get<T>(name: string) {
      return structuredClone(records.get(name) ?? null) as T | null
    },
    async set(name: string, value: unknown) {
      records.set(name, structuredClone(value))
    },
    async delete(name: string) {
      records.delete(name)
    },
  }
  const events: AuditEvent[] = []
  const audit = {
    audit: async (event: AuditEvent) => {
      events.push(event)
    },
  }
  const calls: { url: string; token: string | null; body: unknown }[] = []
  let fail = false
  const send: ConnectorFetch = async (url, init) => {
    assert.equal(init.redirect, 'error')
    if (url === issuer + '/token') {
      const params = init.body as URLSearchParams
      assert.equal(params.get('client_id'), 'studio')
      assert.equal(
        params.get('redirect_uri'),
        origin + '/auth/connectors/jobs/callback'
      )
      assert.ok(params.get('code_verifier'))
      return Response.json({
        access_token: 'secret-' + params.get('code'),
        token_type: 'Bearer',
      })
    }
    const token = new Headers(init.headers).get('authorization')
    if (url === issuer + '/profile')
      return Response.json({ id: 'acct', label: 'My account' })
    calls.push({ url, token, body: init.body })
    if (fail) return new Response('private failure', { status: 503 })
    return Response.json({
      id: 'job-5',
      fields: { title: 'Tree care', private: 'excluded' },
    })
  }
  const open = (application?: Application) =>
    localConnections({
      project,
      application,
      origin,
      registrations,
      credentials,
      send,
    })
  async function connect(account: string, application?: Application) {
    const { connections, target, handle } = open(application)
    const key = target(registrationId)
    const { url } = await connections.start(key, owner)
    const start = await handle(new Request(url), owner)
    assert.equal(start.status, 302)
    const redirect = new URL(start.headers.get('location')!)
    const callback = new URL(redirect.searchParams.get('redirect_uri')!)
    callback.searchParams.set('state', redirect.searchParams.get('state')!)
    callback.searchParams.set('code', account)
    callback.searchParams.set('iss', issuer)
    const request = new Request(callback, {
      headers: { cookie: start.headers.get('set-cookie')!.split(';')[0] },
    })
    await assert.rejects(handle(request, 'other'))
    assert.equal((await handle(request, owner)).status, 200)
    await assert.rejects(handle(request, owner))
    const status = await connections.status(key, owner)
    assert.ok('confirmationId' in status)
    const { confirmationId } = status
    assert.ok(confirmationId)
    await connections.confirm({ ...key, confirmationId }, owner)
    return { ...key, ...project, ...application }
  }
  return {
    open,
    send,
    connect,
    calls,
    events,
    audit,
    outage: (down: boolean) => {
      fail = down
    },
  }
}

test('standalone OAuth read survives reopening, binds approval to the owner and selected record, and filters output', async () => {
  const { connect, open, audit, calls, events } = fixture()
  const key = await connect('personal')
  const policy = open().connections.readers()[0].policy
  const read = (input: ResearchAction, userId = owner) =>
    researchAction(
      open().connections,
      key,
      userId,
      policy,
      { resource: file + 'job-5', ...input },
      audit
    )
  assert.equal((await read({ action: 'status' })).state, 'connected')
  const pending = await read({ action: 'request' })
  assert.equal(pending.state, 'needsApproval')
  const approve = { action: 'approve' as const, requestId: pending.requestId }
  await assert.rejects(read(approve, 'someone-else'))
  assert.equal(
    (await read({ ...approve, resource: file + 'job-4' })).state,
    'expired'
  )
  assert.equal(calls.length, 0)
  const approved = await read(approve)
  assert.equal(approved.state, 'ready')
  assert.deepEqual(approved.items, ['Tree care'])
  assert.deepEqual(calls, [
    { url: table + '/job-5', token: 'Bearer secret-personal', body: undefined },
  ])
  assert.equal((await read(approve)).state, 'expired')
  await read({ action: 'rule', rule: 'deny' })
  assert.equal((await read({ action: 'request' })).state, 'denied')
  assert.equal(calls.length, 1)
  await read({ action: 'rule', rule: 'allow' })
  assert.equal((await read({ action: 'request' })).state, 'ready')
  assert.equal(calls.length, 2)
  await open().connections.disconnect(key)
  await assert.rejects(read({ action: 'request' }))
  assert.doesNotMatch(
    JSON.stringify(events),
    /secret-personal|client-secret|Tree care|excluded/
  )
})

test('stage approval binds the body, stage and initiator, permits one racing write and never replays failed operations', async () => {
  const { connect, open, send, audit, calls, outage, events } = fixture()
  const key = { ...(await connect('stage', development)), ...development }
  const connection = () => open(development).connections
  const binding: Binding<string> = {
    packageName,
    operation: 'createRecord',
    credential,
    scopes: ['write'],
    method: 'POST',
    effect: 'write',
    url: () => table,
    input: (tableId) => ({
      baseId: 'base',
      tableId,
      fields: { title: 'Tree care' },
    }),
    send: bearerTransport(send),
    project: (data) => (data as { id: string }).id,
  }
  const write = (
    input: ResearchAction,
    changes: Partial<Binding<string>> = {}
  ) =>
    stageAction(
      connection(),
      key,
      owner,
      { ...binding, ...changes },
      { resource: 'jobs', ...input },
      audit,
      'agent'
    )
  const pending = await write({ action: 'request' })
  assert.equal(pending.state, 'needsApproval')
  const approve = {
    action: 'approve' as const,
    resource: 'jobs',
    requestId: pending.requestId,
  }
  await assert.rejects(
    stageAction(
      connection(),
      { ...key, stageId: 'prod' },
      owner,
      binding,
      approve,
      audit,
      'agent'
    )
  )
  await assert.rejects(
    researchAction(
      connection(),
      key,
      owner,
      connection().readers()[0].policy,
      { action: 'request', resource: file + 'job-5' },
      audit
    )
  )
  assert.equal(
    (
      await write(approve, {
        input: () => ({
          baseId: 'base',
          tableId: 'jobs',
          fields: { title: 'Changed' },
        }),
      })
    ).state,
    'expired'
  )
  assert.equal(
    (
      await stageAction(
        connection(),
        key,
        owner,
        binding,
        approve,
        audit,
        'application'
      )
    ).state,
    'expired'
  )
  assert.equal(calls.length, 0)
  const results = await Promise.all([write(approve), write(approve)])
  assert.deepEqual(results.map((r) => r.state).sort(), ['expired', 'ready'])
  assert.equal(results.find((r) => r.state === 'ready')?.value, 'job-5')
  assert.deepEqual(calls, [
    {
      url: table,
      token: 'Bearer secret-stage',
      body: JSON.stringify({ fields: { title: 'Tree care' } }),
    },
  ])
  outage(true)
  const retry = {
    ...approve,
    requestId: (await write({ action: 'request' })).requestId,
  }
  await assert.rejects(
    write(retry),
    /Could not complete the approved operation/
  )
  outage(false)
  assert.equal((await write(retry)).state, 'expired')
  assert.equal(calls.length, 2)
  assert.equal((await write({ action: 'request' })).state, 'needsApproval')
  assert.equal(events.at(-2)?.type, 'connector.review.expired')
  assert.doesNotMatch(
    JSON.stringify(events),
    /secret-stage|private failure|Tree care/
  )
})

test('disconnecting and connecting another account during authorization blocks the stale operation and resets policy', async () => {
  const { connect, open, audit, calls } = fixture()
  const key = await connect('old')
  const policy = open().connections.readers()[0].policy
  const read = (input: ResearchAction, observer = audit) =>
    researchAction(
      open().connections,
      key,
      owner,
      policy,
      { resource: file + 'job-5', ...input },
      observer
    )
  await read({ action: 'rule', rule: 'allow' })
  let replaced = false
  await assert.rejects(
    read(
      { action: 'request' },
      {
        async audit(event) {
          if (event.type === 'connector.started') {
            await open().connections.disconnect(key)
            await connect('replacement')
            replaced = true
          }
        },
      }
    ),
    /Could not complete the approved operation/
  )
  assert.ok(replaced)
  assert.equal(calls.length, 0)
  const pending = await read({ action: 'request' })
  assert.equal(pending.state, 'needsApproval')
  const decline = { action: 'decline' as const, requestId: pending.requestId }
  assert.equal((await read(decline)).state, 'denied')
  assert.equal((await read({ ...decline, action: 'approve' })).state, 'expired')
  assert.equal(calls.length, 0)
  const fresh = await read({
    action: 'request',
    resource: file + 'job-5?tracking=excluded#private',
  })
  assert.equal(fresh.resource, file + 'job-5')
  await read({ action: 'approve', requestId: fresh.requestId })
  assert.equal(calls[0].token, 'Bearer secret-replacement')
})
