import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  importableFrom,
  planSealedConnector,
  serializeSealedEntry,
  serversNamedIn,
  silentSources,
} from '../../src/utils/sealed-connector.js'

type State = Parameters<typeof planSealedConnector>[0]

const connector = (changes: {
  schemas?: object
  meta?: object
  secrets?: object[]
  credentials?: object[]
  variables?: object[]
  webhooks?: object
  needs?: string[]
}): State => {
  const meta = changes.meta ?? { list: { functionType: 'user' } }
  return {
    schemas: changes.schemas ?? {},
    addonRequiredParentServices: changes.needs ?? [],
    functions: {
      meta,
      files: new Map(
        Object.keys(meta).map((id) => [
          id,
          { path: `/src/${id}.ts`, exportedName: id.replace('@', '_') },
        ])
      ),
    },
    secrets: { definitions: changes.secrets ?? [] },
    credentials: { definitions: changes.credentials ?? [] },
    variables: { definitions: changes.variables ?? [] },
    triggers: {
      webhookSourceMeta: changes.webhooks ?? {},
      sourceMeta: {},
    },
  } as unknown as State
}
const api = { addresses: ['https://api.example.com'] }
const planned = (state: State, options: object = api) => {
  const result = planSealedConnector(state, options)
  assert.ok('plan' in result, JSON.stringify(result))
  return result.plan
}
const problems = (state: State, options: object = api, named?: string[]) => {
  const result = planSealedConnector(state, options, named)
  assert.ok('problems' in result)
  return result.problems.join('\n')
}
const variable = (name: string, schema: object, more: object = {}) => ({
  name,
  variableId: name,
  displayName: name,
  schema,
  ...more,
})

describe('planSealedConnector', () => {
  test('describes what each function does and takes', () => {
    const input = { type: 'object' }
    const { manifest, actions } = planned(
      connector({
        schemas: { In: input },
        meta: {
          list: { functionType: 'user', readonly: true, title: 'List' },
          add: {
            functionType: 'user',
            description: 'x'.repeat(600),
            inputSchemaName: 'In',
          },
          'add@v2': { functionType: 'user', description: 'newer' },
          helper: { functionType: 'inline' },
        },
      })
    )
    assert.deepEqual(manifest, {
      addresses: ['https://api.example.com'],
      settings: [],
      takesKey: false,
      services: [],
      actions: [
        { name: 'add', effect: 'write', description: 'newer' },
        { name: 'list', effect: 'read', description: 'List' },
      ],
    })
    assert.equal(actions.add!.exportedName, 'add_v2')
  })

  test('takes its servers from what it declares', () => {
    const { manifest, defaults } = planned(
      connector({
        variables: [
          variable('BASE_URL', { default: 'https://eu.acme.dev/v1' }),
          variable('ONLY', { enum: ['https://one.acme.dev'] }),
          variable('LIMIT', { default: 5 }),
        ],
        secrets: [
          {
            name: 'k',
            secretId: 'K',
            allowedHosts: ['hooks.acme.dev', '*.acme.org'],
          },
        ],
      }),
      {}
    )
    assert.deepEqual(manifest.addresses, [
      'https://eu.acme.dev',
      'https://hooks.acme.dev',
      'https://one.acme.dev',
    ])
    assert.deepEqual(manifest.settings, [])
    assert.deepEqual(defaults, {
      BASE_URL: 'https://eu.acme.dev/v1',
      ONLY: 'https://one.acme.dev',
      LIMIT: '5',
    })
  })

  test('asks for what it has to be told', () => {
    const { manifest } = planned(
      connector({
        variables: [
          variable('SITE_URL', { type: 'string' }, { description: 'Yours' }),
          variable('SERVER', {
            enum: ['https://eu.acme.dev', 'https://us.acme.dev'],
          }),
          variable('OWN', { default: 'https://jira.example.com' }),
          variable('EXTRA', { type: 'string' }, { optional: true }),
        ],
      }),
      {}
    )
    assert.deepEqual(manifest.settings, [
      {
        name: 'SITE_URL',
        title: 'SITE_URL',
        description: 'Yours',
        isAddress: true,
      },
      { name: 'SERVER', title: 'SERVER' },
      { name: 'OWN', title: 'OWN', isAddress: true },
    ])
    assert.deepEqual(manifest.addresses, [
      'https://eu.acme.dev',
      'https://us.acme.dev',
    ])
  })

  test('finds where the key goes', () => {
    const credential = (schema: object) =>
      connector({ credentials: [{ name: 'api', type: 'wire', schema }] })
    const object = {
      type: 'object',
      properties: { apiKey: { type: 'string' } },
      required: ['apiKey'],
    }
    assert.deepEqual(planned(credential(object)).key, {
      name: 'api',
      field: 'apiKey',
    })
    assert.deepEqual(planned(credential({ type: 'string' })).key, {
      name: 'api',
    })
    const secret = connector({ secrets: [{ name: 'k', secretId: 'API_KEY' }] })
    assert.deepEqual(planned(secret).key, { name: 'API_KEY' })
    assert.equal(
      planned(secret, { ...api, keyHeader: 'X-Api-Key' }).manifest.keyHeader,
      'x-api-key'
    )
  })

  test('leaves out what only receives webhooks', () => {
    const { manifest, key } = planned(
      connector({
        meta: {
          list: { functionType: 'user' },
          receive: { functionType: 'user' },
        },
        credentials: [
          { name: 'api', schema: { type: 'string' } },
          { name: 'apiWebhookSecret', schema: { type: 'string' } },
        ],
        webhooks: {
          api: { receive: 'receive', credential: 'apiWebhookSecret' },
        },
      })
    )
    assert.deepEqual(
      manifest.actions.map((a) => a.name),
      ['list']
    )
    assert.deepEqual(key, { name: 'api' })
  })

  test('says everything that stands in the way', () => {
    const keyed = connector({ secrets: [{ name: 'k', secretId: 'K' }] })
    assert.match(problems(keyed, {}), /which servers/)
    assert.match(
      problems(connector({}), {}, ['https://api.acme.dev']),
      /names https:\/\/api\.acme\.dev/
    )
    assert.match(problems(connector({ meta: {} })), /no functions/)
    for (const address of ['https://a.example/v1', 'http://a.example', '*'])
      assert.match(
        problems(connector({}), { addresses: [address] }),
        /whole server/
      )
    const two = [
      { name: 'a', schema: { type: 'string' } },
      { name: 'b', schema: { type: 'string' } },
    ]
    assert.match(problems(connector({ credentials: two })), /2 keys \(a, b\)/)
    const login = { type: 'object', properties: {}, required: ['a', 'b'] }
    assert.match(
      problems(connector({ credentials: [{ name: 'a', schema: login }] })),
      /more than one value/
    )
    assert.match(
      problems(
        connector({
          credentials: [
            { name: 'a', oauth2: { appCredentialSecretId: 'APP' } },
          ],
          secrets: [{ name: 'app', secretId: 'APP' }],
        })
      ),
      /OAuth/
    )
  })

  test('needs only what a sealed addon is given', () => {
    const { manifest } = planned(
      connector({ needs: ['variables', 'content', 'credentialService'] })
    )
    assert.deepEqual(manifest.services, ['content'])
    assert.match(
      problems(connector({ needs: ['secrets', 'kysely', 'aiEmbedding'] })),
      /uses aiEmbedding, kysely of the app/
    )
  })

  test('one that needs no key and names no server reaches nothing', () => {
    assert.deepEqual(planned(connector({}), {}).manifest.addresses, [])
  })

  test('the entry imports each function and factory from its source', () => {
    const plan = planned(connector({}))
    const entry = serializeSealedEntry(
      plan,
      { singleton: { path: '/src/services.ts', variable: 'make' } },
      (file) => `..${file}`
    )
    assert.match(
      entry,
      /import \{ list as action0 \} from "\.\.\/src\/list\.ts"/
    )
    assert.match(
      entry,
      /import \{ make as createSingletonServices \} from "\.\.\/src\/services\.ts"/
    )
    assert.match(entry, /context: new AsyncLocalStorage\(\)/)
    assert.doesNotMatch(entry, /createWireServices/)
  })
})

test('finds the servers code names, but not what it says about them', () => {
  assert.deepEqual(
    serversNamedIn(`
      // 'https://comment.acme.dev'
      /** "https://doc.acme.dev" */
      defineSecret({ docsUrl: 'https://docs.acme.dev/keys', description: "https://about.acme.dev" })
      const base = free ? 'https://free.acme.dev/v2/' : \`https://api.acme.dev/\${version}\`
      const own = 'https://jira.example.com'
    `),
    ['https://api.acme.dev', 'https://free.acme.dev']
  )
})

test('says whose events stay silent', () => {
  const state = connector({ webhooks: { stripe: { receive: 'receive' } } })
  assert.deepEqual(silentSources(state), ['stripe'])
})

test('knows what of a package an app could import', () => {
  assert.deepEqual(
    importableFrom({
      './package.json': './package.json',
      './sealed/*': './sealed/*',
      '.': { types: './dist/index.d.ts', import: './dist/index.js' },
    }),
    ['./dist/index.d.ts', './dist/index.js']
  )
  assert.deepEqual(importableFrom({ './meta': './dist/meta.json' }), [])
})
