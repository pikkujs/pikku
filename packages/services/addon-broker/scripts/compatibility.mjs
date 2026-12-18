import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { AddonBroker, connectors } from '../dist/index.js'
import { loadConnector } from '../dist/catalogue.js'
import { withTransport } from '../dist/transport.js'

// Even a package ignoring the scoped transport must not reach a real account.
assert.ok(
  process.allowedNodeEnvironmentFlags.has('--allow-net') &&
    process.permission &&
    !process.permission.has('net'),
  'Run with network disabled using Node 26 and --permission'
)

// Only fill required properties. A schema we cannot sample is an inconclusive
// probe. Recursive fields, hand-written validators and unions may need fixtures.
function sample(schema, depth = 0) {
  if (!schema || depth > 10) return null
  if (schema.const !== undefined) return schema.const
  if (schema.enum) return schema.enum[0]
  if (schema.anyOf || schema.oneOf)
    return sample((schema.anyOf ?? schema.oneOf)[0], depth + 1)
  switch (schema.type) {
    case 'object':
      return Object.fromEntries(
        (schema.required ?? []).map((key) => [
          key,
          sample(schema.properties?.[key], depth + 1),
        ])
      )
    case 'array':
      return schema.minItems ? [sample(schema.items, depth + 1)] : []
    case 'integer':
    case 'number':
      return schema.minimum ?? 1
    case 'boolean':
      return true
    case 'null':
      return null
    case 'string':
      if (schema.format === 'email') return 'user@example.invalid'
      if (schema.format === 'uri') return 'https://example.invalid/'
      if (schema.format === 'date-time') return '2026-01-01T00:00:00Z'
      if (schema.format === 'date') return '2026-01-01'
      if (schema.format === 'uuid')
        return '41111111-1111-4111-8111-111111111111'
  }
  return 'probe'
}
const fixture = (schema) =>
  schema
    ? sample(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }))
    : {}
const broker = new AddonBroker({
  authorize: async () => 'allow',
  audit: { audit: async () => {} },
})
const project = { organizationId: 'probe', projectId: 'probe' }
const consumer = {
  ...project,
  purpose: 'application',
  stageId: 'local',
  stageType: 'development',
}
const scopes = ['probe']

// First observe what the real service builds. Then pass an exact URL and
// method binding through the public broker and verify the fake transport ran.
// This observed URL must never become an allowlist for a live deployment.
async function probe(name, operation, entry, credential, variables) {
  const { handler } = entry
  let step = 'input'
  try {
    const input = fixture(handler.input)
    const data = handler.input
      ? await handler.input.parseAsync(structuredClone(input))
      : undefined
    step = 'service'
    const services = await entry.services(credential, variables)
    let request
    step = 'dispatch'
    const stop = new Error('Captured request')
    try {
      await withTransport(
        async (url, init) => {
          request = { url, method: init.method ?? 'GET' }
          throw stop
        },
        () => handler.func(services, data)
      )
    } catch (e) {
      if (!request) throw e
    }
    step = 'destination'
    const url = new URL(request.url)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      /undefined|pikku-broker-placeholder|%7[BD]|[{}]/i.test(
        url.origin + url.pathname
      ) ||
      !['GET', 'POST', 'DELETE', 'PATCH', 'PUT'].includes(request.method)
    )
      return step
    step = 'response'
    const response = fixture(handler.output)
    let sent = 0
    step = 'binding'
    const grant = broker.grant(
      {
        ...project,
        id: 'fixture',
        credential,
        scopes,
        read: async () => 'synthetic',
      },
      {
        packageName: name,
        operation,
        credential,
        scopes,
        variables,
        method: request.method,
        effect: request.method === 'GET' ? 'read' : 'write',
        url: () => url.href,
        input: () => input,
        async send(token, target, init) {
          if (
            token !== 'synthetic' ||
            target !== url.href ||
            init.redirect !== 'error' ||
            init.method !== request.method
          )
            throw new Error('Mismatched call')
          sent++
          return Response.json(response)
        },
        project: () => true,
      },
      { consumer, resource: 'probe', actorId: 'probe', initiator: 'agent' }
    )
    try {
      const result = await grant
        .forConsumer(consumer)
        .execute(name + ':' + operation)
      assert.equal(sent, 1)
      assert.equal(result, true)
      return 'passed'
    } catch {
      return sent ? 'response' : 'binding'
    } finally {
      grant.revoke()
    }
  } catch {
    return step
  }
}

// Exercising a tenant connector requires synthetic host configuration.
// Never fall back to a real domain or credential from the environment.
const testVariables = {
  '@pikku/addon-google-cloud-storage': {
    GOOGLE_CLOUD_STORAGE_PROJECT_ID: 'probe',
  },
  '@pikku/addon-zendesk': {
    ZENDESK_BASE_URL: 'https://tenant.example.invalid',
  },
  '@pikku/addon-mattermost': {
    MATTERMOST_BASE_URL: 'https://tenant.example.invalid/api/v4',
  },
}
const inventory = {}
const counts = {}
for (const { name, version } of connectors) {
  const catalogue = await loadConnector(name)
  const entry = import.meta.resolve(name)
  const services = await readFile(new URL('services.js', entry), 'utf8')
  const credential =
    services.match(/(?:getCredential|getSecret)\(['"]([^'"]+)/)?.[1] ??
    {
      '@pikku/addon-gmail': 'gmailOAuth',
      '@pikku/addon-google-cloud-storage': 'googleCloudStorageOAuth',
      '@pikku/addon-mandrill': 'MANDRILL_API_KEY',
      '@pikku/addon-sendgrid': 'SENDGRID_API_KEY',
      '@pikku/addon-mailgun': 'MAILGUN_CREDENTIALS',
      '@pikku/addon-resend': 'RESEND_CREDENTIALS',
    }[name] ??
    'probe'
  const variables = testVariables[name] ?? {}
  const actions = {}
  for (const [operation, entry] of catalogue) {
    const status = await probe(name, operation, entry, credential, variables)
    ;(actions[status] ??= []).push(operation)
    counts[status] = (counts[status] ?? 0) + 1
  }
  inventory[name] = { version, actions }
}
const withoutPass = Object.keys(inventory).filter(
  (name) => !inventory[name].actions.passed
)
console.log(JSON.stringify({ counts, withoutPass, inventory }, null, 2))
console.error({ counts, withoutPass })
for (const [provider, operation] of Object.entries({
  airtable: 'listRecords',
  gmail: 'messageGet',
  'google-sheets': 'valuesGet',
  github: 'reposGet',
  hubspot: 'contactGet',
  notion: 'retrieveAPage',
})) {
  assert.ok(
    inventory['@pikku/addon-' + provider]?.actions.passed?.includes(operation),
    provider + ' ' + operation + ' failed'
  )
}
