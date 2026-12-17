import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UnauthorizedError } from '@pikku/core/errors'
import { LocalCredentialService } from '@pikku/core/services'
import { approveConnector, credentialConnection } from '../src/index.js'

const project = { organizationId: 'solo', projectId: 'shop' }
const research = { ...project, purpose: 'research' as const, runId: 'import-1' }
const production = {
  ...project,
  purpose: 'application' as const,
  stageId: 'live',
  stageType: 'production',
}
const operation = async (key: string, resource: string) => {
  assert.equal(key, 'local-key')
  return resource
}
const connector = {
  credential: 'sheet',
  operations: {
    columns: { effect: 'read' as const, scopes: ['view'], execute: operation },
    update: { effect: 'write' as const, scopes: ['edit'], execute: operation },
    admin: { effect: 'read' as const, scopes: ['admin'], execute: operation },
  },
}
async function fixture() {
  const store = new LocalCredentialService()
  await store.set('sheet', 'local-key', 'owner')
  const source = await credentialConnection<string>(store, {
    ...project,
    credential: 'sheet',
    scopes: ['view', 'edit'],
    userId: 'owner',
  })
  const approval = {
    resource: 'sheet-a',
    consumer: research,
    expiresAt: Date.now() + 60000,
    operations: ['columns'],
  }
  return { source, store, approval }
}

test('connecting an account gives each consumer only its approved operations and resource', async () => {
  const { source, approval } = await fixture()
  const grant = approveConnector(source, connector, approval)
  const tools = grant.forConsumer(research)
  approval.operations.push('update')
  approval.resource = 'sheet-b'
  assert.deepEqual(tools.operations, ['columns'])
  assert.equal(await tools.execute('columns'), 'sheet-a')
  await assert.rejects(tools.execute('update'), UnauthorizedError)
  await assert.rejects(tools.execute('toString'), UnauthorizedError)
  for (const other of [
    production,
    { ...research, projectId: 'other' },
    { ...research, organizationId: 'other' },
    { ...research, runId: 'other' },
  ])
    assert.throws(() => grant.forConsumer(other), UnauthorizedError)
  const stage = approveConnector(source, connector, {
    consumer: production,
    operations: ['update'],
    resource: 'sheet-a',
  })
  assert.throws(() => stage.forConsumer(research), UnauthorizedError)
  assert.throws(
    () => stage.forConsumer({ ...production, stageType: 'preview' }),
    UnauthorizedError
  )
  grant.revoke()
  await assert.rejects(tools.execute('columns'), UnauthorizedError)
  assert.equal(await stage.forConsumer(production).execute('update'), 'sheet-a')
})

test('research requires explicit expiry and cannot be granted writes, extra scopes or a different project', async () => {
  const { source, approval } = await fixture()
  for (const change of [
    { expiresAt: undefined },
    { expiresAt: Date.now() - 1 },
    { expiresAt: Infinity },
    { operations: ['update'] },
    { operations: ['admin'] },
    { operations: ['constructor'] },
    { consumer: { ...research, projectId: 'other' } },
    { resource: '' },
  ])
    assert.throws(
      () => approveConnector(source, connector, { ...approval, ...change }),
      UnauthorizedError
    )
  assert.throws(
    () =>
      approveConnector(
        source,
        { ...connector, credential: 'different' },
        approval
      ),
    UnauthorizedError
  )
})

test('local key replacement or deletion does not silently transfer access', async () => {
  const { source, approval, store } = await fixture()
  const tools = approveConnector(source, connector, approval).forConsumer(
    research
  )
  await store.set('sheet', 'another-key', 'owner')
  await assert.rejects(tools.execute('columns'), UnauthorizedError)
  await store.delete('sheet', 'owner')
  await assert.rejects(tools.execute('columns'), UnauthorizedError)
})

test('revocation during a credential read blocks dispatch', async () => {
  const { source, approval } = await fixture()
  let complete!: (key: string) => void
  const pending = new Promise<string>((resolve) => {
    complete = resolve
  })
  const grant = approveConnector(
    { ...source, read: () => pending },
    connector,
    approval
  )
  const call = grant.forConsumer(research).execute('columns')
  grant.revoke()
  complete('local-key')
  await assert.rejects(call, UnauthorizedError)
})
